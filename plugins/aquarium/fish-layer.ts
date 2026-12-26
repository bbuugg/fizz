import { Color, Mesh, OrthographicCamera, Scene, ShaderMaterial, WebGLRenderer } from 'three'
import { fishGeometry } from './fish-model'
import { clamp, type Fish, type Pellet } from './school'
import { createReefObjects } from './reef-objects'
import { species } from './tank'

// 身体和尾鳍使用同一条连续行波，法线跟随中心线的斜率旋转。
const vertexShader = `
  attribute vec3 pigment;
  attribute float part;
  uniform float phase, bite, kind, power, finPhase;
  varying vec3 surfaceColor, n, local;
  varying float section;
  void main() {
    vec3 p = position;
    local = p;
    section = part;
    surfaceColor = pigment;
    float k = max(0., (14. - p.x) / 50.);
    float a = phase - k * 3.6;
    float bend = power * 12. * k * k * sin(a);
    float slope = power * -.24 * k * (2. * sin(a) - 3.6 * k * cos(a));
    vec3 norm = normal;
    norm.x -= slope * norm.z;
    p.z += bend;
    if (part == 2.) p.z += sign(position.z) * (1. + sin(finPhase + .8)) * (7. - p.x) * .15;
    if (kind == 7.) {
      float wing = max(0., abs(position.z) - 9.);
      p.y += power * .015 * wing * wing * sin(phase - wing * .05);
      norm.z -= power * sign(position.z) * .03 * wing * sin(phase - wing * .05) * norm.y;
    }
    if (part == 5.) p.y += (p.y + .6) * bite * 3.;
    n = normalMatrix * norm;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
  }`

const fragmentShader = `
  uniform float kind;
  uniform vec3 tint, shade;
  varying vec3 surfaceColor, n, local;
  varying float section;
  void main() {
    vec3 base = surfaceColor;
    float x = local.x, y = local.y;
    vec3 ink = vec3(.009, .024, .07);
    if (section < .5) {
      base = mix(base, shade, smoothstep(1., 14., y));
      if (kind == 0. || kind == 3. || kind == 6.) {
        float band = min(abs(x + 10. + .022*y*y), abs(x - 6. - .018*y*y));
        if (kind == 0.) {
          base = mix(ink, base, smoothstep(4., 5., band));
          base = mix(vec3(1., .96, .83), base, smoothstep(2.5, 3.4, band));
        } else base = mix(ink, base, smoothstep(2., 3., band));
      } else if (kind == 1.) {
        if (abs(y - 6. + .018*x*x) < 3. || length(vec2(x+5., y)) < 6.) base = ink;
      } else if (kind == 2.) {
        if (y < 0. && x < 6.) base = vec3(1., .03, .06);
        if (abs(y - 1.) < 1.6) base = vec3(.3, 1., 1.);
      } else if (kind == 4.) {
        if (length(vec2(x+8.,y-4.)) < 7. || length(vec2(x-6.,y+5.)) < 5. || x>18.) base = vec3(.94,.055,.016);
      } else if (kind == 5.) base = mix(shade, base, smoothstep(-16., 14., x));
      base = mix(base, vec3(1.,.94,.8), .38 * smoothstep(3., 14., -y));
    }
    if (kind == 7. && (section < .5 || abs(section - 4.) < .1)) {
      float d = length(fract(local.xz / 7. + .2 * sin(local.zx)) - .5);
      base = mix(base, vec3(.86,1.,1.), 1. - smoothstep(.08,.19,d));
    }
    vec3 N = normalize(n + vec3(0.,0.,.00001));
    vec3 L = normalize(vec3(-.38,.82,.52));
    float diffuse = max(0., dot(N,L));
    float shine = pow(max(0., dot(N, normalize(L + vec3(0.,0.,1.)))), 26.);
    float rim = pow(1. - abs(N.z), 3.);
    vec3 color = base * (.49 + .66 * diffuse) + .27 * shine + vec3(.06,.16,.23) * rim;
    if (abs(section - 3.) < .1) color = base + .14 * shine;
    gl_FragColor = vec4(color * tint, 1.);
    #include <colorspace_fragment>
  }`

export function pose(f: Fish, time: number) {
  const depth = Math.sin(time * .24 * f.tempo + f.serial * 2.4 + f.kind * 1.3 + f.shy)
  return {
    depth,
    yaw: -Math.acos(clamp(f.face, -1, 1) * .97) + .09 * f.power * Math.sin(f.wave),
    pitch: f.tilt + clamp(-f.vy / (Math.abs(f.vx) + 52), -.42, .42),
    roll: (f.kind === 7 ? .77 : .08) + f.bank + .07 * f.power * Math.cos(f.wave),
    scale: species[f.kind][6] * (.98 + .12 * depth) * (f.kind === 4 ? 1.13 : 1)
  }
}

export function createFishLayer() {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' })
  if (!gl) return null
  const renderer = new WebGLRenderer({ canvas, context: gl, alpha: true })
  const scene = new Scene(), camera = new OrthographicCamera(0, 1, 1, 0, 1, 1000)
  camera.position.z = 500
  const geometries = new Map<number, ReturnType<typeof fishGeometry>>()
  const models = new Map<Fish, Mesh<ReturnType<typeof fishGeometry>, ShaderMaterial>>()
  let shaderFailed = false
  renderer.debug.onShaderError = () => { shaderFailed = true }
  const objects = createReefObjects(scene)
  const tint = new Color()
  return {
    draw(c: CanvasRenderingContext2D, school: Fish[], w: number, h: number, size: number, time: number, theme: number, food: Pellet[], inkAge: number, approval: boolean) {
      if (gl.isContextLost()) return false
      const ratio = Math.min(c.canvas.width / w, 1.5, 1800 / Math.max(w, h))
      const width = Math.max(1, Math.round(w * ratio)), height = Math.max(1, Math.round(h * ratio))
      if (canvas.width !== width || canvas.height !== height || camera.right !== w || camera.top !== h) {
        renderer.setSize(width, height, false)
        camera.right = w; camera.top = h; camera.updateProjectionMatrix()
      }
      tint.setHex(theme === 2 ? 0xa9caff : theme === 1 ? 0xffd7cb : 0xffffff)
      for (const [fish, mesh] of models) {
        if (school.includes(fish)) continue
        scene.remove(mesh); mesh.material.dispose(); models.delete(fish)
      }
      for (const f of school) {
        let mesh = models.get(f)
        if (!mesh) {
          const geometry = geometries.get(f.kind) ?? fishGeometry(f.kind)
          geometries.set(f.kind, geometry)
          const material = new ShaderMaterial({ vertexShader, fragmentShader, uniforms: {
            power: { value: 1 }, finPhase: { value: 0 },
            phase: { value: 0 }, bite: { value: 0 }, kind: { value: f.kind },
            shade: { value: new Color(species[f.kind][3]) }, tint: { value: tint }
          } })
          mesh = new Mesh(geometry, material)
          models.set(f, mesh); scene.add(mesh)
        }
        const p = pose(f, time)
        mesh.position.set(f.x, h - f.y, p.depth * 140)
        mesh.rotation.set(p.roll, p.yaw, p.pitch, 'YZX')
        mesh.scale.setScalar(size * p.scale * (approval ? 1.08 : 1))
        mesh.material.uniforms.power.value = f.power
        mesh.material.uniforms.finPhase.value = f.fin
        mesh.material.uniforms.phase.value = f.wave
        mesh.material.uniforms.bite.value = f.bite / .44
      }
      objects.update(w, h, size, time, inkAge, food, tint)
      renderer.render(scene, camera)
      if (shaderFailed) throw new Error('WebGL shader compilation failed')
      c.drawImage(canvas, 0, 0, w, h)
      return true
    },
    dispose() {
      objects.dispose()
      models.forEach(mesh => mesh.material.dispose())
      geometries.forEach(geometry => geometry.dispose())
      renderer.dispose(); renderer.forceContextLoss()
    }
  }
}
