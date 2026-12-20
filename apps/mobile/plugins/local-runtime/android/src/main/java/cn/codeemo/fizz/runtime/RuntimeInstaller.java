package cn.codeemo.fizz.runtime;

import android.content.Context;
import android.os.Build;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

/** 下载经签名的 GitHub runtime manifest，并原子安装 rootfs / Node；不从 APK 解包运行环境。 */
final class RuntimeInstaller {
    private static final String SIGNING_KEY_ID = "fizz-runtime-rsa-2026-v1";

    private final Context context;
    private final RuntimeEngine engine;
    private final BooleanSupplier cancelled;
    private final File base;
    private volatile HttpURLConnection activeDownload;

    RuntimeInstaller(Context context, RuntimeEngine engine, BooleanSupplier cancelled) {
        this.context = context;
        this.engine = engine;
        this.cancelled = cancelled;
        this.base = new File(context.getFilesDir(), "fizz-runtime");
    }

    void install() throws Exception {
        base.mkdirs();
        File cachedManifest = new File(base, "manifest.signed.json");
        // 已验证并完整安装的版本无需联网；APK 更新时 URL 变化，再下载对应版本。
        String manifestUrl = resource("fizz_runtime_manifest_url");
        File cachedUrl = new File(base, "manifest.url");
        boolean cached = cachedManifest.isFile() && cachedManifest.length() <= 128 * 1024 && cachedUrl.isFile() &&
            manifestUrl.equals(new String(Files.readAllBytes(cachedUrl.toPath()), StandardCharsets.UTF_8));
        byte[] envelopeBytes = cached ? Files.readAllBytes(cachedManifest.toPath()) : downloadBytes(manifestUrl, 128 * 1024);
        JSONObject envelope = new JSONObject(new String(envelopeBytes, StandardCharsets.UTF_8));
        if (envelope.getInt("format") != 1 || !SIGNING_KEY_ID.equals(envelope.getString("keyId"))) {
            throw new IllegalStateException("不支持的本机运行环境清单");
        }
        byte[] payload = Base64.decode(envelope.getString("payload"), Base64.DEFAULT);
        verifyManifest(payload, Base64.decode(envelope.getString("signature"), Base64.DEFAULT));
        JSONObject manifest = new JSONObject(new String(payload, StandardCharsets.UTF_8));
        if (manifest.getInt("format") != 1) throw new IllegalStateException("不支持的运行环境格式");
        if (!Arrays.asList(Build.SUPPORTED_ABIS).contains(manifest.getString("abi"))) {
            throw new IllegalStateException("GitHub 上的本机运行环境与手机 CPU 架构不匹配");
        }
        String appVersion = context.getPackageManager()
            .getPackageInfo(context.getPackageName(), 0).versionName;
        if (!appVersion.equals(manifest.getString("appVersion"))) {
            throw new IllegalStateException("本机运行环境与当前 APK 版本不匹配，请先更新 Fizz");
        }
        if (context.getApplicationInfo().targetSdkVersion > 28) {
            throw new IllegalStateException("PRoot 本机运行包必须使用 targetSdk 28，请重新构建 APK");
        }
        if (!new File(context.getApplicationInfo().nativeLibraryDir, "libproot.so").canExecute()) {
            throw new IllegalStateException("APK 缺少 Android PRoot 启动器，请重新安装");
        }
        JSONObject launchers = manifest.getJSONObject("launcher");
        for (String name : new String[]{"libproot.so", "libproot-loader.so", "libtalloc.so", "libandroid-shmem.so"}) {
            File file = new File(context.getApplicationInfo().nativeLibraryDir, name);
            JSONObject expected = launchers.getJSONObject(name);
            if (file.length() != expected.getLong("bytes") || !sha256(file).equals(expected.getString("sha256"))) {
                throw new IllegalStateException("APK 启动器与签名运行环境不匹配，请重新安装匹配的 APK");
            }
        }

        JSONObject system = manifest.getJSONObject("system");
        JSONObject engineArchive = manifest.getJSONObject("engine");
        long totalWork = system.getLong("bytes") + system.getLong("unpackedBytes") +
            engineArchive.getLong("bytes") + engineArchive.getLong("unpackedBytes");
        long offset = installPart("rootfs", system,
            manifest.getString("systemVersion") + "/" + manifest.getString("abi"), true,
            totalWork, 0);
        installPart("engine", engineArchive, engineArchive.getString("sha256"), false,
            totalWork, offset);
        for (String name : new String[]{"data", "home", "workspace", "shm", "empty"}) new File(base, name).mkdirs();
        for (String name : new String[]{"dev", "dev/shm", "proc", "sys", "tmp", "run", "root", "data", "workspace", "opt/fizz", "system", "apex"}) {
            new File(base, "rootfs/" + name).mkdirs();
        }
        File hosts = new File(base, "rootfs/etc/hosts");
        if (!Files.exists(hosts.toPath(), java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
            Files.write(hosts.toPath(), "127.0.0.1 localhost\n::1 localhost ip6-localhost\n".getBytes(StandardCharsets.UTF_8));
        }
        File temporary = new File(base, "manifest.pending");
        Files.write(temporary.toPath(), envelopeBytes);
        Files.move(temporary.toPath(), cachedManifest.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        Files.write(cachedUrl.toPath(), manifestUrl.getBytes(StandardCharsets.UTF_8));
        engine.progress = 100;
        engine.log("本机运行环境就绪（" + manifest.getString("abi") + "，Fizz " + appVersion + "）");
    }

    private long installPart(
        String name, JSONObject archive, String version, boolean system,
        long totalWork, long offset
    ) throws Exception {
        File current = new File(base, name);
        File previous = new File(base, name + ".previous");
        File staging = new File(base, name + ".staging");
        if (!current.exists() && previous.exists() && !previous.renameTo(current)) {
            throw new IllegalStateException("无法恢复上次运行环境更新");
        }
        File marker = new File(current, ".fizz-version");
        if (marker.isFile()) {
            String installed = new String(Files.readAllBytes(marker.toPath()), StandardCharsets.UTF_8).trim();
            if (installed.equals(version)) {
                RuntimeArchive.deleteTree(previous);
                RuntimeArchive.deleteTree(staging);
                return offset + archive.getLong("bytes") + archive.getLong("unpackedBytes");
            }
            // 用户可能在 Linux 内自行安装软件；系统代际不兼容时不能静默覆盖这份环境。
            if (system) throw new IllegalStateException("此版本需要新的 Linux 系统环境；现有数据已保留，请检查安装日志");
        } else if (current.exists()) {
            throw new IllegalStateException("运行环境版本标记缺失；现有目录已保留，请检查安装日志");
        }

        long bytes = archive.getLong("bytes");
        long unpacked = archive.getLong("unpackedBytes");
        if (bytes <= 0 || unpacked <= 0 || base.getUsableSpace() < bytes + unpacked + unpacked / 5) {
            throw new IllegalStateException("手机空间不足，下载并解包本机环境需要更多可用空间");
        }
        String file = archive.getString("file");
        if (!file.equals(system ? "system.tgz" : "engine.tgz")) throw new IllegalStateException("运行环境清单文件名不合法");

        File downloaded = new File(base, name + ".download");
        RuntimeArchive.deleteTree(staging);
        try {
            engine.log("从 GitHub 下载 " + file);
            downloadArchive(archive.getString("downloadUrl"), downloaded, bytes, offset, totalWork);
            if (downloaded.length() != bytes || !sha256(downloaded).equals(archive.getString("sha256"))) {
                throw new IllegalStateException(file + " SHA-256 校验失败，下载文件已拒绝安装");
            }
            engine.log("校验通过，解包 " + file);
            final int[] lastPercent = {-1};
            try (InputStream input = new FileInputStream(downloaded)) {
                RuntimeArchive.extract(input, staging, cancelled, progressBytes -> {
                    int percent = (int) Math.min(100, progressBytes * 100 / Math.max(1, unpacked));
                    if (percent != lastPercent[0]) {
                        lastPercent[0] = percent;
                        engine.progress = (int) Math.min(99, (offset + bytes + progressBytes) * 100 / Math.max(1, totalWork));
                        engine.publish();
                    }
                });
            }
            Files.write(new File(staging, ".fizz-version").toPath(), version.getBytes(StandardCharsets.UTF_8));
            if (cancelled.getAsBoolean()) throw new InterruptedException("安装已取消");
            RuntimeArchive.deleteTree(previous);
            if (current.exists() && !current.renameTo(previous)) throw new IllegalStateException("无法暂存旧运行环境");
            if (!staging.renameTo(current)) {
                if (previous.exists() && !previous.renameTo(current)) throw new IllegalStateException("运行环境激活及恢复失败，旧环境已保留在 .previous");
                throw new IllegalStateException("无法激活运行环境");
            }
            RuntimeArchive.deleteTree(previous);
            return offset + bytes + unpacked;
        } finally {
            Files.deleteIfExists(downloaded.toPath());
            RuntimeArchive.deleteTree(staging);
        }
    }

    private byte[] downloadBytes(String address, int limit) throws Exception {
        HttpURLConnection connection = openDownload(address);
        try {
            int code = connection.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) throw new IllegalStateException("GitHub 运行环境清单下载失败（HTTP " + code + "）");
            try (InputStream input = connection.getInputStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (cancelled.getAsBoolean()) throw new InterruptedException("下载已取消");
                    if (output.size() + count > limit) throw new IllegalStateException("GitHub 运行环境清单超出大小限制");
                    output.write(buffer, 0, count);
                }
                return output.toByteArray();
            }
        } finally {
            connection.disconnect();
            activeDownload = null;
        }
    }

    private void downloadArchive(String address, File target, long expectedBytes, long offset, long totalWork) throws Exception {
        HttpURLConnection connection = openDownload(address);
        try {
            int code = connection.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) throw new IllegalStateException("GitHub 本机运行环境下载失败（HTTP " + code + "）");
            long contentLength = connection.getContentLengthLong();
            if (contentLength > 0 && contentLength != expectedBytes) throw new IllegalStateException("GitHub 运行环境文件大小与签名清单不一致");
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(target)) {
                byte[] buffer = new byte[65536];
                long countTotal = 0;
                int lastPercent = -1;
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (cancelled.getAsBoolean()) throw new InterruptedException("下载已取消");
                    countTotal += count;
                    if (countTotal > expectedBytes) throw new IllegalStateException("GitHub 运行环境文件超出签名清单大小");
                    output.write(buffer, 0, count);
                    int percent = (int) Math.min(99, (offset + countTotal) * 100 / Math.max(1, totalWork));
                    if (percent != lastPercent) {
                        lastPercent = percent;
                        engine.progress = percent;
                        engine.publish();
                    }
                }
                output.getFD().sync();
                if (countTotal != expectedBytes) throw new IllegalStateException("GitHub 运行环境下载不完整");
            }
        } finally {
            connection.disconnect();
            activeDownload = null;
        }
    }

    void cancel() {
        HttpURLConnection connection = activeDownload;
        if (connection != null) connection.disconnect();
    }

    private HttpURLConnection openDownload(String address) throws Exception {
        URL url = checkedGithubUrl(address);
        for (int redirects = 0; redirects <= 5; redirects++) {
            if (cancelled.getAsBoolean()) throw new InterruptedException("下载已取消");
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            activeDownload = connection;
            if (cancelled.getAsBoolean()) {
                connection.disconnect();
                activeDownload = null;
                throw new InterruptedException("下载已取消");
            }
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(30000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("User-Agent", "Fizz-Android-Runtime");
            int code;
            try { code = connection.getResponseCode(); }
            catch (Exception failure) { connection.disconnect(); activeDownload = null; throw failure; }
            if (code != 301 && code != 302 && code != 303 && code != 307 && code != 308) return connection;
            String location = connection.getHeaderField("Location");
            connection.disconnect();
            activeDownload = null;
            if (location == null) throw new IllegalStateException("GitHub 下载重定向缺少地址");
            url = new URL(url, location);
            String host = url.getHost();
            if (!"https".equalsIgnoreCase(url.getProtocol()) || url.getUserInfo() != null ||
                (url.getPort() != -1 && url.getPort() != 443) ||
                !(host.equals("github.com") || host.equals("release-assets.githubusercontent.com") || host.equals("objects.githubusercontent.com"))) {
                throw new IllegalStateException("GitHub 下载重定向地址不受信任");
            }
        }
        throw new IllegalStateException("GitHub 下载重定向过多");
    }

    private static URL checkedGithubUrl(String address) throws Exception {
        URI uri = URI.create(address);
        if (!"https".equalsIgnoreCase(uri.getScheme()) ||
            uri.getUserInfo() != null || (uri.getPort() != -1 && uri.getPort() != 443) ||
            !"github.com".equalsIgnoreCase(uri.getHost()) ||
            !uri.getPath().startsWith("/bbuugg/fizz/releases/download/")) {
            throw new IllegalStateException("运行环境下载地址不在受信任的 GitHub Release 范围内");
        }
        return uri.toURL();
    }

    private String resource(String name) {
        int id = context.getResources().getIdentifier(name, "string", context.getPackageName());
        if (id == 0) throw new IllegalStateException("APK 缺少运行环境发布配置，请重新构建");
        return context.getString(id);
    }

    private void verifyManifest(byte[] payload, byte[] signed) throws Exception {
        byte[] encodedKey = Base64.decode(resource("fizz_runtime_signing_public_key"), Base64.DEFAULT);
        Signature verifier = Signature.getInstance("SHA256withRSA");
        verifier.initVerify(KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(encodedKey)));
        verifier.update(payload);
        if (!verifier.verify(signed)) throw new IllegalStateException("GitHub 本机运行环境清单签名无效");
    }

    private String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (cancelled.getAsBoolean()) throw new InterruptedException("校验已取消");
                digest.update(buffer, 0, count);
            }
        }
        StringBuilder result = new StringBuilder();
        for (byte value : digest.digest()) result.append(String.format(java.util.Locale.ROOT, "%02x", value & 255));
        return result.toString();
    }
}
