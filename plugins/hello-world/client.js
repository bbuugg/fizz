/* 由 scripts/build-plugin-client.mjs 生成，别手改 —— 改 client.tsx / client.jsx */
window.__FIZZ_PLUGIN__("hello-world", (__FIZZ_HOST__) => {
var __fizzModule=(function(e){Object.defineProperty(e,Symbol.toStringTag,{value:`Module`});var t=__FIZZ_HOST__.React;t.Fragment;function n(e,n,r){let i=n||{},a={},o;for(let e in i)if(e===`children`)o=i[e];else if(e===`key`)continue;else a[e]=i[e];return r!=null&&(a.key=r),o===void 0?t.createElement(e,a):t.createElement(e,a,o)}var r=(e,t,r)=>n(e,t,r);return e.render=function(e){return e===`main`?r(`div`,{className:`flex h-full items-center justify-center p-6`,children:r(`h1`,{className:`text-2xl font-semibold text-foreground`,children:`Hello World`})}):null},e})({});
  var __m = __fizzModule;
  if (__m && typeof __m.render !== 'function' && __m.default) {
    __m = typeof __m.default === 'function' ? { render: __m.default } : __m.default;
  }
  if (!__m || typeof __m.render !== 'function') {
    throw new Error("插件「hello-world」的前端入口需要 export 一个 render(surfaceId, ctx) 函数");
  }
  return __m;
});