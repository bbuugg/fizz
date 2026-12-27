const e=require("./rolldown-runtime-54aZLpaQ.js"),t=require("./SafeHtml-Dx3Zwyag.js"),n=require("./utils-BoUwLAWd.js");let r=require("@fizz/ui/button"),i=require("@fizz/ui/label");require("./utils-CVlqMCtV.js");const a=require("./jszip_min-CjgCs9yk.js");let o=require("lucide-react");const s=require("./marked_esm-TEDIAcWv.js"),c=require("./jsx-runtime-B68C7JjI.js"),l=require("./turndown_browser_es-C0QLvT8u.js"),u=require("./MonacoEditor-DGNPTG-D.js");var d=e.r({__assign:()=>F,__asyncDelegator:()=>D,__asyncGenerator:()=>E,__asyncValues:()=>O,__await:()=>T,__awaiter:()=>_,__classPrivateFieldGet:()=>M,__classPrivateFieldSet:()=>N,__createBinding:()=>y,__decorate:()=>m,__exportStar:()=>b,__extends:()=>f,__generator:()=>v,__importDefault:()=>j,__importStar:()=>A,__makeTemplateObject:()=>k,__metadata:()=>g,__param:()=>h,__read:()=>S,__rest:()=>p,__spread:()=>C,__spreadArrays:()=>w,__values:()=>x});function f(e,t){P(e,t);function n(){this.constructor=e}e.prototype=t===null?Object.create(t):(n.prototype=t.prototype,new n)}function p(e,t){var n={};for(var r in e)Object.prototype.hasOwnProperty.call(e,r)&&t.indexOf(r)<0&&(n[r]=e[r]);if(e!=null&&typeof Object.getOwnPropertySymbols==`function`)for(var i=0,r=Object.getOwnPropertySymbols(e);i<r.length;i++)t.indexOf(r[i])<0&&Object.prototype.propertyIsEnumerable.call(e,r[i])&&(n[r[i]]=e[r[i]]);return n}function m(e,t,n,r){var i=arguments.length,a=i<3?t:r===null?r=Object.getOwnPropertyDescriptor(t,n):r,o;if(typeof Reflect==`object`&&typeof Reflect.decorate==`function`)a=Reflect.decorate(e,t,n,r);else for(var s=e.length-1;s>=0;s--)(o=e[s])&&(a=(i<3?o(a):i>3?o(t,n,a):o(t,n))||a);return i>3&&a&&Object.defineProperty(t,n,a),a}function h(e,t){return function(n,r){t(n,r,e)}}function g(e,t){if(typeof Reflect==`object`&&typeof Reflect.metadata==`function`)return Reflect.metadata(e,t)}function _(e,t,n,r){function i(e){return e instanceof n?e:new n(function(t){t(e)})}return new(n||=Promise)(function(n,a){function o(e){try{c(r.next(e))}catch(e){a(e)}}function s(e){try{c(r.throw(e))}catch(e){a(e)}}function c(e){e.done?n(e.value):i(e.value).then(o,s)}c((r=r.apply(e,t||[])).next())})}function v(e,t){var n={label:0,sent:function(){if(a[0]&1)throw a[1];return a[1]},trys:[],ops:[]},r,i,a,o={next:s(0),throw:s(1),return:s(2)};return typeof Symbol==`function`&&(o[Symbol.iterator]=function(){return this}),o;function s(e){return function(t){return c([e,t])}}function c(o){if(r)throw TypeError(`Generator is already executing.`);for(;n;)try{if(r=1,i&&(a=o[0]&2?i.return:o[0]?i.throw||((a=i.return)&&a.call(i),0):i.next)&&!(a=a.call(i,o[1])).done)return a;switch(i=0,a&&(o=[o[0]&2,a.value]),o[0]){case 0:case 1:a=o;break;case 4:return n.label++,{value:o[1],done:!1};case 5:n.label++,i=o[1],o=[0];continue;case 7:o=n.ops.pop(),n.trys.pop();continue;default:if(a=n.trys,!(a=a.length>0&&a[a.length-1])&&(o[0]===6||o[0]===2)){n=0;continue}if(o[0]===3&&(!a||o[1]>a[0]&&o[1]<a[3])){n.label=o[1];break}if(o[0]===6&&n.label<a[1]){n.label=a[1],a=o;break}if(a&&n.label<a[2]){n.label=a[2],n.ops.push(o);break}a[2]&&n.ops.pop(),n.trys.pop();continue}o=t.call(e,n)}catch(e){o=[6,e],i=0}finally{r=a=0}if(o[0]&5)throw o[1];return{value:o[0]?o[1]:void 0,done:!0}}}function y(e,t,n,r){r===void 0&&(r=n),e[r]=t[n]}function b(e,t){for(var n in e)n!=="default"&&!t.hasOwnProperty(n)&&(t[n]=e[n])}function x(e){var t=typeof Symbol==`function`&&Symbol.iterator,n=t&&e[t],r=0;if(n)return n.call(e);if(e&&typeof e.length==`number`)return{next:function(){return e&&r>=e.length&&(e=void 0),{value:e&&e[r++],done:!e}}};throw TypeError(t?`Object is not iterable.`:`Symbol.iterator is not defined.`)}function S(e,t){var n=typeof Symbol==`function`&&e[Symbol.iterator];if(!n)return e;var r=n.call(e),i,a=[],o;try{for(;(t===void 0||t-->0)&&!(i=r.next()).done;)a.push(i.value)}catch(e){o={error:e}}finally{try{i&&!i.done&&(n=r.return)&&n.call(r)}finally{if(o)throw o.error}}return a}function C(){for(var e=[],t=0;t<arguments.length;t++)e=e.concat(S(arguments[t]));return e}function w(){for(var e=0,t=0,n=arguments.length;t<n;t++)e+=arguments[t].length;for(var r=Array(e),i=0,t=0;t<n;t++)for(var a=arguments[t],o=0,s=a.length;o<s;o++,i++)r[i]=a[o];return r}function T(e){return this instanceof T?(this.v=e,this):new T(e)}function E(e,t,n){if(!Symbol.asyncIterator)throw TypeError(`Symbol.asyncIterator is not defined.`);var r=n.apply(e,t||[]),i,a=[];return i={},o(`next`),o(`throw`),o(`return`),i[Symbol.asyncIterator]=function(){return this},i;function o(e){r[e]&&(i[e]=function(t){return new Promise(function(n,r){a.push([e,t,n,r])>1||s(e,t)})})}function s(e,t){try{c(r[e](t))}catch(e){d(a[0][3],e)}}function c(e){e.value instanceof T?Promise.resolve(e.value.v).then(l,u):d(a[0][2],e)}function l(e){s(`next`,e)}function u(e){s(`throw`,e)}function d(e,t){e(t),a.shift(),a.length&&s(a[0][0],a[0][1])}}function D(e){var t={},n;return r(`next`),r(`throw`,function(e){throw e}),r(`return`),t[Symbol.iterator]=function(){return this},t;function r(r,i){t[r]=e[r]?function(t){return(n=!n)?{value:T(e[r](t)),done:r===`return`}:i?i(t):t}:i}}function O(e){if(!Symbol.asyncIterator)throw TypeError(`Symbol.asyncIterator is not defined.`);var t=e[Symbol.asyncIterator],n;return t?t.call(e):(e=typeof x==`function`?x(e):e[Symbol.iterator](),n={},r(`next`),r(`throw`),r(`return`),n[Symbol.asyncIterator]=function(){return this},n);function r(t){n[t]=e[t]&&function(n){return new Promise(function(r,a){n=e[t](n),i(r,a,n.done,n.value)})}}function i(e,t,n,r){Promise.resolve(r).then(function(t){e({value:t,done:n})},t)}}function k(e,t){return Object.defineProperty?Object.defineProperty(e,"raw",{value:t}):e.raw=t,e}function A(e){if(e&&e.__esModule)return e;var t={};if(e!=null)for(var n in e)Object.hasOwnProperty.call(e,n)&&(t[n]=e[n]);return t.default=e,t}function j(e){return e&&e.__esModule?e:{default:e}}function M(e,t){if(!t.has(e))throw TypeError(`attempted to get private field on non-instance`);return t.get(e)}function N(e,t,n){if(!t.has(e))throw TypeError(`attempted to set private field on non-instance`);return t.set(e,n),n}var P,F,I=e.n((()=>{P=function(e,t){return P=Object.setPrototypeOf||{__proto__:[]}instanceof Array&&function(e,t){e.__proto__=t}||function(e,t){for(var n in t)t.hasOwnProperty(n)&&(e[n]=t[n])},P(e,t)},F=function(){return F=Object.assign||function(e){for(var t,n=1,r=arguments.length;n<r;n++)for(var i in t=arguments[n],t)Object.prototype.hasOwnProperty.call(t,i)&&(e[i]=t[i]);return e},F.apply(this,arguments)}})),L=e.t((e=>{Object.defineProperty(e,"__esModule",{value:!0}),e.documentTemplate=e.defaultMargins=void 0,e.defaultMargins={top:1440,right:1440,bottom:1440,left:1440,header:720,footer:720,gutter:0},e.documentTemplate=function(e,t,n,r){return`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document
  xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:ns6="http://schemas.openxmlformats.org/schemaLibrary/2006/main"
  xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
  xmlns:ns8="http://schemas.openxmlformats.org/drawingml/2006/chartDrawing"
  xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
  xmlns:ns11="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"
  xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram"
  xmlns:ns13="urn:schemas-microsoft-com:office:excel"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:v="urn:schemas-microsoft-com:vml"
  xmlns:w10="urn:schemas-microsoft-com:office:word"
  xmlns:ns17="urn:schemas-microsoft-com:office:powerpoint"
  xmlns:odx="http://opendope.org/xpaths"
  xmlns:odc="http://opendope.org/conditions"
  xmlns:odq="http://opendope.org/questions"
  xmlns:odi="http://opendope.org/components"
  xmlns:odgm="http://opendope.org/SmartArt/DataHierarchy"
  xmlns:ns24="http://schemas.openxmlformats.org/officeDocument/2006/bibliography"
  xmlns:ns25="http://schemas.openxmlformats.org/drawingml/2006/compatibility"
  xmlns:ns26="http://schemas.openxmlformats.org/drawingml/2006/lockedCanvas">
  <w:body>
    <w:altChunk r:id="htmlChunk" />
    <w:sectPr>
      <w:pgSz w:w="`+e+`" w:h="`+t+`" w:orient="`+n+`" />
      <w:pgMar w:top="`+r.top+`"
               w:right="`+r.right+`"
               w:bottom="`+r.bottom+`"
               w:left="`+r.left+`"
               w:header="`+r.header+`"
               w:footer="`+r.footer+`"
               w:gutter="`+r.gutter+`"/>
    </w:sectPr>
  </w:body>
</w:document>
`}})),R=e.t((e=>{Object.defineProperty(e,"__esModule",{value:!0}),e.mhtDocumentTemplate=void 0,e.mhtDocumentTemplate=function(e,t){return`MIME-Version: 1.0
Content-Type: multipart/related;
    type="text/html";
    boundary="----=mhtDocumentPart"


------=mhtDocumentPart
Content-Type: text/html;
    charset="utf-8"
Content-Transfer-Encoding: quoted-printable
Content-Location: file:///C:/fake/document.html

`+e+`

`+t+`

------=mhtDocumentPart--
`}})),z=e.t((e=>{Object.defineProperty(e,"__esModule",{value:!0}),e.mhtPartTemplate=void 0,e.mhtPartTemplate=function(e,t,n,r){return`------=mhtDocumentPart
Content-Type: `+e+`
Content-Transfer-Encoding: `+t+`
Content-Location: `+n+`

`+r+`
`}})),B=e.t((t=>{Object.defineProperty(t,"__esModule",{value:!0});var n=(I(),e.i(d));n.__exportStar(L(),t),n.__exportStar(R(),t),n.__exportStar(z(),t)})),V=e.t((e=>{Object.defineProperty(e,"__esModule",{value:!0}),e.getMHTdocument=void 0;var t=B();e.getMHTdocument=function(e){var r=n(e),i=r.imageContentParts.join(`
`);return e=r.htmlSource.replace(/\=/g,`=3D`),t.mhtDocumentTemplate(e,i)};function n(e){var n=[];return/<img/g.test(e)&&(e=e.replace(/"data:(\w+\/\w+);(\w+),(\S+)"/g,function(e,r,i,a){var o=n.length,s=r.split(`/`)[1],c=`file:///C:/fake/image`+o+`.`+s;return n.push(t.mhtPartTemplate(r,i,c,a)),`"`+c+`"`})),{htmlSource:e,imageContentParts:n}}})),H=e.t((e=>{Object.defineProperty(e,"__esModule",{value:!0}),e.contentTypesXml=void 0,e.contentTypesXml=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType=
    "application/vnd.openxmlformats-package.relationships+xml" />
  <Override PartName="/word/document.xml" ContentType=
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/afchunk.mht" ContentType="message/rfc822"/>
</Types>
`})),U=e.t((e=>{Object.defineProperty(e,"__esModule",{value:!0}),e.documentXmlRels=void 0,e.documentXmlRels=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk"
    Target="/word/afchunk.mht" Id="htmlChunk" />
</Relationships>
`})),W=e.t((e=>{Object.defineProperty(e,"__esModule",{value:!0}),e.relsXml=void 0,e.relsXml=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship
      Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"
      Target="/word/document.xml" Id="R09c83fafc067488e" />
</Relationships>
`})),G=e.t((t=>{Object.defineProperty(t,"__esModule",{value:!0});var n=(I(),e.i(d));n.__exportStar(H(),t),n.__exportStar(U(),t),n.__exportStar(W(),t)})),K=e.t((e=>{Object.defineProperty(e,"__esModule",{value:!0});var t=typeof Symbol==`function`&&typeof Symbol.iterator==`symbol`?function(e){return typeof e}:function(e){return e&&typeof Symbol==`function`&&e.constructor===Symbol&&e!==Symbol.prototype?`symbol`:typeof e},n=typeof window<`u`&&window.document!==void 0,r=(typeof self>`u`?`undefined`:t(self))===`object`&&self.constructor&&self.constructor.name===`DedicatedWorkerGlobalScope`,i=typeof process<`u`&&process.versions!=null&&process.versions.node!=null;e.isBrowser=n,e.isWebWorker=r,e.isNode=i,e.isJsDom=function(){return typeof window<`u`&&window.name===`nodejs`||navigator.userAgent.includes(`Node.js`)||navigator.userAgent.includes(`jsdom`)}})),q=e.t((t=>{Object.defineProperty(t,"__esModule",{value:!0}),t.addFiles=t.generateDocument=void 0;var n=(I(),e.i(d)),r=V(),i=G(),a=B(),o=K(),s={orientation:`portrait`,margins:{}};function c(e,t){return n.__assign(n.__assign({},e),t)}t.generateDocument=function(e){return n.__awaiter(this,void 0,void 0,function(){var t;return n.__generator(this,function(n){switch(n.label){case 0:return[4,e.generateAsync({type:`arraybuffer`})];case 1:return t=n.sent(),o.isBrowser?[2,new Blob([t],{type:`application/vnd.openxmlformats-officedocument.wordprocessingml.document`})]:[2,new Buffer(new Uint8Array(t))]}})})};function l(e){return o.isBrowser?new Blob([e]):new Buffer(e,`utf-8`)}function u(e){var t=e.orientation,n=e.margins,r=c(a.defaultMargins,n),i=0,o=0;return t===`landscape`?(o=12240,i=15840):(i=12240,o=15840),a.documentTemplate(i,o,t,r)}t.addFiles=function(e,t,n){var a=c(s,n);return e.file(`[Content_Types].xml`,l(i.contentTypesXml),{createFolders:!1}),e.folder(`_rels`).file(`.rels`,l(i.relsXml),{createFolders:!1}),e.folder(`word`).file(`document.xml`,u(a),{createFolders:!1}).file(`afchunk.mht`,r.getMHTdocument(t),{createFolders:!1}).folder(`_rels`).file(`document.xml.rels`,l(i.documentXmlRels),{createFolders:!1})}})),J=e.t((t=>{Object.defineProperty(t,"__esModule",{value:!0}),t.asBlob=void 0;var n=(I(),e.i(d)),r=q(),i=a.t();t.asBlob=function(e,t){return t===void 0&&(t={}),n.__awaiter(this,void 0,void 0,function(){var a;return n.__generator(this,function(n){switch(n.label){case 0:return a=new i,r.addFiles(a,e,t),[4,r.generateDocument(a)];case 1:return[2,n.sent()]}})})}}))(),Y=`# Markdown 转 Word

本文档演示 **Markdown 转 Word** 功能。

## 功能特点

- 标题、**加粗**、*斜体* 和 \`行内代码\`
- 有序和无序列表
- 表格、引用和链接

## 示例表格

| 姓名   | 角色     | 分数 |
| ------ | -------- | ---- |
| 张三   | 工程师   | 95   |
| 李四   | 设计师   | 88   |

## 代码块

\`\`\`js
function greet(name) {
  return \`Hello, \${name}!\`;
}
\`\`\`

> 提示：导出的文件可直接用 Microsoft Word 或 WPS 打开。

[了解更多 Markdown 语法](https://www.markdownguide.org/)
`,X=`
  body { font-family: 'Calibri', 'Microsoft YaHei', sans-serif; font-size: 12pt; line-height: 1.6; color: #000; }
  h1 { font-size: 22pt; } h2 { font-size: 18pt; } h3 { font-size: 15pt; }
  h4, h5, h6 { font-size: 12pt; }
  code { font-family: 'Consolas', monospace; background: #f5f5f5; padding: 1px 4px; }
  pre { font-family: 'Consolas', monospace; background: #f5f5f5; padding: 10px; border: 1px solid #ddd; white-space: pre-wrap; }
  blockquote { border-left: 4px solid #ccc; margin-left: 0; padding-left: 12px; color: #555; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #999; padding: 6px 10px; }
  th { background: #f0f0f0; }
  img { max-width: 100%; }
`,Z=460;exports.default=function(){let[a,d]=c.v(`md2word`),[f,p]=c.v(``),[m,h]=c.v(``),[g,_]=c.v(null),[v,y]=c.v(``),[b,x]=c.v(null),[S,C]=c.v(!1),[w,T]=c.v(!1),[E,D]=c.v(!1),O=c._(null),k=c._(null);c.p(()=>{if(a===`md2word`){if(!f.trim())h(``);else try{let e=s.t.parse(f,{async:!1});h(e)}catch{h(``)}}},[f,a]);let A=()=>{d(e=>e===`md2word`?`word2md`:`md2word`),x(null)},j=e=>{let t=e.target.files?.[0];if(!t)return;let n=new FileReader;n.onload=e=>{p(e.target?.result??``),x(null)},n.onerror=()=>x(`读取文件失败`),n.readAsText(t),e.target.value=``},M=async()=>{if(m){T(!0);try{let e=`<!DOCTYPE html><html><head><meta charset="utf-8"><style>${X}</style></head><body>${await t.n(m)}</body></html>`,n=await(0,J.asBlob)(e,{orientation:`portrait`,margins:{top:720,right:720,bottom:720,left:720}}),r=URL.createObjectURL(n),i=document.createElement(`a`);i.href=r,i.download=`markdown-document.docx`,document.body.appendChild(i),i.click(),document.body.removeChild(i),URL.revokeObjectURL(r)}catch{x(`导出 Word 文档失败`)}finally{T(!1)}}},N=()=>{m&&(navigator.clipboard.writeText(m),C(!0),setTimeout(()=>C(!1),2e3))},P=async t=>{if(!/\.docx$/i.test(t.name))x(`请选择 .docx 格式的 Word 文件`);else{D(!0),x(null),_(t.name);try{let n=await t.arrayBuffer(),r=await __FIZZ_IMPORT__(`./lib-DpTRYUrk.js`).then(()=>e.a(require("./lib-DpTRYUrk.js").default,1)),i=await(r.default?.convertToHtml?r.default:r).convertToHtml({arrayBuffer:n}),a=new l.t({headingStyle:`atx`,codeBlockStyle:`fenced`}).turndown(i.value);y(a)}catch(e){x(`Word 文档解析失败: ${e instanceof Error?e.message:String(e)}`),y(``),_(null)}finally{D(!1)}}},F=e=>{let t=e.target.files?.[0];t&&P(t),e.target.value=``},I=e=>{if(e.preventDefault(),a!==`word2md`)return;let t=e.dataTransfer.files?.[0];t&&P(t)},L=()=>{v&&(navigator.clipboard.writeText(v),C(!0),setTimeout(()=>C(!1),2e3))},R=()=>{if(!v)return;let e=new Blob([v],{type:`text/markdown;charset=utf-8`}),t=URL.createObjectURL(e),n=document.createElement(`a`);n.href=t,n.download=`${(g||`document`).replace(/\.docx$/i,``)}.md`,document.body.appendChild(n),n.click(),document.body.removeChild(n),URL.revokeObjectURL(t)},z=()=>{a===`md2word`&&(p(Y),x(null))},B=()=>{x(null),a===`md2word`?(p(``),h(``)):(y(``),_(null))},V=a===`md2word`?!f:!v&&!g;return c.n(c.t,{children:c.n(`div`,{children:c.r(`div`,{className:`max-w-6xl mx-auto px-4 py-6 space-y-4`,children:[b&&c.r(`div`,{className:`flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-600`,children:[c.n(o.TriangleAlert,{className:`size-4 shrink-0`}),b]}),c.n(`input`,{ref:O,type:`file`,accept:`.md,.markdown,.txt`,className:`hidden`,onChange:j}),c.n(`input`,{ref:k,type:`file`,accept:`.docx`,className:`hidden`,onChange:F}),c.r(`div`,{className:`grid gap-4 lg:grid-cols-2 items-start`,children:[c.r(`div`,{className:`flex flex-col gap-2`,children:[c.r(`div`,{className:`flex items-center justify-between`,children:[c.n(`div`,{className:`flex items-center gap-2`,children:c.r(`div`,{className:`inline-flex rounded-md border border-border p-0.5`,children:[c.n(`button`,{className:n.t(`rounded px-2.5 py-0.5 text-xs font-medium transition-colors`,a===`md2word`?`bg-primary text-white`:`text-muted-foreground hover:bg-accent`),onClick:()=>d(`md2word`),children:`MD → Word`}),c.n(`button`,{className:n.t(`rounded px-2.5 py-0.5 text-xs font-medium transition-colors`,a===`word2md`?`bg-primary text-white`:`text-muted-foreground hover:bg-accent`),onClick:()=>d(`word2md`),children:`Word → MD`})]})}),c.r(`div`,{className:`flex gap-1.5`,children:[c.n(r.Button,{variant:`outline`,size:`sm`,onClick:A,title:`切换方向`,children:c.n(o.ArrowLeftRight,{className:`size-3.5`})}),a===`md2word`?c.r(c.t,{children:[c.n(r.Button,{variant:`outline`,size:`sm`,onClick:()=>O.current?.click(),children:c.n(o.Upload,{className:`size-3.5`})}),c.r(r.Button,{variant:`outline`,size:`sm`,onClick:z,children:[c.n(o.Star,{className:`size-3.5`}),` 示例`]})]}):c.r(r.Button,{variant:`outline`,size:`sm`,onClick:()=>k.current?.click(),children:[c.n(o.FileUp,{className:`size-3.5`}),` 选择文件`]}),c.r(r.Button,{variant:`outline`,size:`sm`,onClick:B,disabled:V,className:`text-red-500`,children:[c.n(o.Eraser,{className:`size-3.5`}),` 清空`]})]})]}),a===`md2word`?c.n(`div`,{style:{height:Z},children:c.n(u.n,{value:f,onChange:p,language:`markdown`,height:`100%`,showLineNumbersToggle:!0,showWordWrapToggle:!0})}):c.n(`div`,{className:`flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-border bg-card p-6 text-center transition-colors hover:border-primary/50 hover:bg-accent cursor-pointer`,style:{height:Z},onClick:()=>k.current?.click(),onDragOver:e=>e.preventDefault(),onDrop:I,children:E?c.r(c.t,{children:[c.n(o.Loader2,{className:`size-8 animate-spin text-primary`}),c.n(`p`,{className:`text-sm text-muted-foreground`,children:`正在解析 Word 文档…`})]}):g?c.r(c.t,{children:[c.n(o.FileText,{className:`size-8 text-primary`}),c.r(`div`,{children:[c.n(`p`,{className:`text-sm font-medium text-foreground`,children:g}),c.n(`p`,{className:`text-xs text-muted-foreground`,children:`点击重新选择文件`})]})]}):c.r(c.t,{children:[c.n(o.FileUp,{className:`size-8 text-muted-foreground`}),c.r(`div`,{children:[c.n(`p`,{className:`text-sm font-medium text-foreground`,children:`点击选择或拖拽 .docx 文件`}),c.n(`p`,{className:`text-xs text-muted-foreground`,children:`支持 Microsoft Word（.docx）格式`})]})]})})]}),c.r(`div`,{className:`flex flex-col gap-2`,children:[c.r(`div`,{className:`flex items-center justify-between`,children:[c.n(i.Label,{className:`text-sm font-medium`,children:a===`md2word`?`预览`:`Markdown 输出`}),c.n(`div`,{className:`flex gap-1.5`,children:a===`md2word`?c.r(c.t,{children:[c.r(r.Button,{variant:`outline`,size:`sm`,onClick:N,disabled:!m,children:[S?c.n(o.Check,{className:`size-3.5`}):c.n(o.Copy,{className:`size-3.5`}),S?`已复制`:`复制 HTML`]}),c.r(r.Button,{size:`sm`,onClick:M,disabled:!m||w,children:[w?c.n(o.Loader2,{className:`size-3.5 animate-spin`}):c.n(o.Download,{className:`size-3.5`}),`导出 Word`]})]}):c.r(c.t,{children:[c.r(r.Button,{variant:`outline`,size:`sm`,onClick:L,disabled:!v,children:[S?c.n(o.Check,{className:`size-3.5`}):c.n(o.Copy,{className:`size-3.5`}),S?`已复制`:`复制`]}),c.r(r.Button,{variant:`outline`,size:`sm`,onClick:R,disabled:!v,children:[c.n(o.Download,{className:`size-3.5`}),` 下载 .md`]})]})})]}),a===`md2word`?c.n(t.t,{className:`markdown-body max-w-none overflow-y-auto overflow-x-hidden rounded-lg border border-border bg-card p-4`,style:{height:Z},html:m||`<p>输入 Markdown 后这里会显示预览</p>`}):c.n(`div`,{style:{height:Z},children:c.n(u.n,{value:v,readOnly:!0,language:`markdown`,height:`100%`,showLineNumbersToggle:!0,showWordWrapToggle:!0})})]})]})]})})})};