require("./rolldown-runtime-54aZLpaQ.js");const e=require("./SafeHtml-BvOlL1ts.js"),t=require("./utils-BoUwLAWd.js");let n=require("@fizz/ui/button"),r=require("@fizz/ui/label");require("./utils-CVlqMCtV.js");let i=require("lucide-react");const a=require("./marked_esm-TEDIAcWv.js"),o=require("./jsx-runtime-BeDa4FqA.js"),s=require("./MonacoEditor-DeDecEQk.js");var c=`# Markdown 转 PDF

本文档演示 **Markdown 转 PDF** 功能，导出的 PDF 可直接打印或分享。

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

> 提示：导出的 PDF 由浏览器端生成，文本与排版与预览一致。

[了解更多 Markdown 语法](https://www.markdownguide.org/)
`,l=`
  .md-pdf-export { box-sizing: border-box; padding: 24px 28px; font-family: 'Microsoft YaHei','PingFang SC','Hiragino Sans GB','Segoe UI',sans-serif; font-size: 14px; line-height: 1.75; color: #1f2328; }
  .md-pdf-export * { box-sizing: border-box; }
  .md-pdf-export h1 { font-size: 26px; line-height: 1.3; margin: 0 0 16px; padding-bottom: 8px; border-bottom: 1px solid #e5e7eb; color: #111827; }
  .md-pdf-export h2 { font-size: 21px; line-height: 1.3; margin: 24px 0 12px; color: #111827; }
  .md-pdf-export h3 { font-size: 17px; margin: 20px 0 10px; color: #111827; }
  .md-pdf-export h4, .md-pdf-export h5, .md-pdf-export h6 { font-size: 15px; margin: 16px 0 8px; color: #111827; }
  .md-pdf-export p { margin: 0 0 12px; }
  .md-pdf-export a { color: #2563eb; text-decoration: underline; word-break: break-all; }
  .md-pdf-export strong { font-weight: 700; }
  .md-pdf-export em { font-style: italic; }
  .md-pdf-export del { text-decoration: line-through; }
  .md-pdf-export code { font-family: 'Consolas','SFMono-Regular',monospace; font-size: 12.5px; background: #f3f4f6; color: #b91c1c; padding: 1px 5px; border-radius: 4px; }
  .md-pdf-export pre { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; overflow-x: auto; margin: 0 0 14px; }
  .md-pdf-export pre code { background: transparent; color: #0f172a; padding: 0; font-size: 12.5px; }
  .md-pdf-export blockquote { border-left: 4px solid #cbd5e1; margin: 0 0 14px; padding: 4px 16px; color: #475569; background: #f8fafc; border-radius: 0 6px 6px 0; }
  .md-pdf-export ul, .md-pdf-export ol { margin: 0 0 12px; padding-left: 24px; }
  .md-pdf-export li { margin: 4px 0; }
  .md-pdf-export hr { border: none; border-top: 1px solid #e5e7eb; margin: 20px 0; }
  .md-pdf-export img { max-width: 100%; border-radius: 6px; }
  .md-pdf-export table { border-collapse: collapse; width: 100%; margin: 0 0 14px; font-size: 13px; }
  .md-pdf-export th, .md-pdf-export td { border: 1px solid #cbd5e1; padding: 7px 10px; text-align: left; }
  .md-pdf-export th { background: #f1f5f9; font-weight: 700; color: #111827; }
`,u=460;exports.default=function(){let[d,f]=o.v(`md2pdf`),[p,m]=o.v(``),[h,g]=o.v(``),[_,v]=o.v(null),[y,b]=o.v(``),[x,S]=o.v(null),[C,w]=o.v(!1),[T,E]=o.v(!1),D=o._(null),O=o._(null);o.p(()=>{if(d===`md2pdf`){if(!p.trim())g(``);else try{let e=a.t.parse(p,{async:!1});g(e)}catch{g(``)}}},[p,d]);let k=()=>{f(e=>e===`md2pdf`?`pdf2md`:`md2pdf`),S(null)},A=e=>{let t=e.target.files?.[0];if(!t)return;let n=new FileReader;n.onload=e=>{m(e.target?.result??``),S(null)},n.onerror=()=>S(`读取文件失败`),n.readAsText(t),e.target.value=``},j=async()=>{if(!p.trim())return;S(null);let t=null,n=!1,r=()=>{n||(n=!0,t&&t.parentNode&&setTimeout(()=>{t&&t.parentNode&&t.parentNode.removeChild(t)},300))};try{let i=`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>Markdown 文档</title><style>${l}
        @page { size: A4; margin: 16mm 14mm; }
        body { margin: 0; background: #ffffff; }
        .md-pdf-export { padding: 0; }
        @media print {
          .md-pdf-export h1, .md-pdf-export h2, .md-pdf-export h3, .md-pdf-export h4 { break-after: avoid; }
          .md-pdf-export pre, .md-pdf-export table, .md-pdf-export blockquote, .md-pdf-export img { break-inside: avoid; }
          .md-pdf-export tr, .md-pdf-export li { break-inside: avoid; }
        }
      </style></head><body><div class="md-pdf-export">${await e.n(a.t.parse(p,{async:!1}))}</div></body></html>`;t=document.createElement(`iframe`),t.style.position=`fixed`,t.style.right=`0`,t.style.bottom=`0`,t.style.width=`0px`,t.style.height=`0px`,t.style.border=`0`,t.setAttribute(`aria-hidden`,`true`),document.body.appendChild(t);let o=t.contentWindow;if(!o)throw Error(`无法创建打印窗口`);o.onafterprint=r;let s=o.document;s.open(),s.write(i),s.close();let c=()=>{try{o.focus(),o.print()}catch{}setTimeout(r,3e3)};s.readyState===`complete`?c():(t.onload=c,setTimeout(()=>{n||c()},1e3))}catch{S(`导出 PDF 失败，请稍后重试`),r()}},M=()=>{h&&(navigator.clipboard.writeText(h),w(!0),setTimeout(()=>w(!1),2e3))},N=async e=>{if(!/\.pdf$/i.test(e.name))S(`请选择 .pdf 格式的 PDF 文件`);else{E(!0),S(null),v(e.name);try{let t=await __FIZZ_IMPORT__(`./pdf-ClKiVUku.js`).then(()=>require("./pdf-ClKiVUku.js")),n=new(await(__FIZZ_IMPORT__(`./pdf_worker_min-B3-QXK8n.js`).then(()=>require("./pdf_worker_min-B3-QXK8n.js")))).default;t.GlobalWorkerOptions.workerPort=n;let r=await e.arrayBuffer(),i=t.getDocument({data:r});try{let e=await i.promise,t=[];for(let n=1;n<=e.numPages;n++){let r=await(await e.getPage(n)).getTextContent(),i=[];for(let e of r.items)typeof e==`object`&&e&&`str`in e&&i.push(e);t.push(i)}let n=P(t);b(n)}finally{await i.destroy(),n.terminate(),t.GlobalWorkerOptions.workerPort=null}}catch(e){S(`PDF 解析失败: ${e instanceof Error?e.message:String(e)}`),b(``),v(null)}finally{E(!1)}}},P=e=>{let t=[];for(let n of e){let e=[],r=[...n].sort((e,t)=>t.transform[5]-e.transform[5]),i=null;for(let t of r){let n=Math.abs(t.transform[3])||t.height||12,r=t.transform[5];!i||Math.abs(i.y-r)>n*.5?(i={text:t.str,y:r,size:n},e.push(i)):i.text+=t.str}t.push(e)}let n=new Map;for(let e of t)for(let t of e){let e=Math.round(t.size);n.set(e,(n.get(e)??0)+1)}let r=12,i=0;for(let[e,t]of n)t>i&&(i=t,r=e);r<=0&&(r=12);let a=[],o=1/0,s=!0;for(let e of t){s||a.push(``);for(let t of e){let e=t.text.replace(/\s+([，。、！？；：）】」』])/g,`$1`).trim();if(!e){a.push(``);continue}let n=t.size/r,i=o===1/0?0:o-t.y;!s&&i>r*1.4&&a[a.length-1]!==``&&a.push(``);let c=n>=2?1:n>=1.6?2:n>=1.35?3:n>=1.18?4:0,l=e;c>0?l=`${`#`.repeat(c)} ${e}`:/^[•·▪◦‣–—-]/.test(e)&&(l=e.replace(/^[•·▪◦‣–—-]\s*/,`- `)),a.push(l),o=t.y,s=!1}}return a.join(`
`).replace(/\n{3,}/g,`

`).replace(/^\n+/,``).replace(/\n+$/,``)},F=e=>{let t=e.target.files?.[0];t&&N(t),e.target.value=``},I=e=>{if(e.preventDefault(),d!==`pdf2md`)return;let t=e.dataTransfer.files?.[0];t&&N(t)},L=()=>{y&&(navigator.clipboard.writeText(y),w(!0),setTimeout(()=>w(!1),2e3))},R=()=>{if(!y)return;let e=new Blob([y],{type:`text/markdown;charset=utf-8`}),t=URL.createObjectURL(e),n=document.createElement(`a`);n.href=t,n.download=`${(_||`document`).replace(/\.pdf$/i,``)}.md`,document.body.appendChild(n),n.click(),document.body.removeChild(n),URL.revokeObjectURL(t)},z=()=>{d===`md2pdf`&&(m(c),S(null))},B=()=>{S(null),d===`md2pdf`?(m(``),g(``)):(b(``),v(null))},V=d===`md2pdf`?!p:!y&&!_;return o.n(o.t,{children:o.n(`div`,{children:o.r(`div`,{className:`max-w-6xl mx-auto px-4 py-6 space-y-4`,children:[x&&o.r(`div`,{className:`flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-600`,children:[o.n(i.TriangleAlert,{className:`size-4 shrink-0`}),x]}),o.n(`input`,{ref:D,type:`file`,accept:`.md,.markdown,.txt`,className:`hidden`,onChange:A}),o.n(`input`,{ref:O,type:`file`,accept:`.pdf`,className:`hidden`,onChange:F}),o.r(`div`,{className:`grid gap-4 lg:grid-cols-2 items-start`,children:[o.r(`div`,{className:`flex flex-col gap-2`,children:[o.r(`div`,{className:`flex items-center justify-between`,children:[o.n(`div`,{className:`flex items-center gap-2`,children:o.r(`div`,{className:`inline-flex rounded-md border border-border p-0.5`,children:[o.n(`button`,{className:t.t(`rounded px-2.5 py-0.5 text-xs font-medium transition-colors`,d===`md2pdf`?`bg-primary text-white`:`text-muted-foreground hover:bg-accent`),onClick:()=>f(`md2pdf`),children:`MD → PDF`}),o.n(`button`,{className:t.t(`rounded px-2.5 py-0.5 text-xs font-medium transition-colors`,d===`pdf2md`?`bg-primary text-white`:`text-muted-foreground hover:bg-accent`),onClick:()=>f(`pdf2md`),children:`PDF → MD`})]})}),o.r(`div`,{className:`flex gap-1.5`,children:[o.n(n.Button,{variant:`outline`,size:`sm`,onClick:k,title:`切换方向`,children:o.n(i.ArrowLeftRight,{className:`size-3.5`})}),d===`md2pdf`?o.r(o.t,{children:[o.n(n.Button,{variant:`outline`,size:`sm`,onClick:()=>D.current?.click(),children:o.n(i.Upload,{className:`size-3.5`})}),o.r(n.Button,{variant:`outline`,size:`sm`,onClick:z,children:[o.n(i.Star,{className:`size-3.5`}),` 示例`]})]}):o.r(n.Button,{variant:`outline`,size:`sm`,onClick:()=>O.current?.click(),children:[o.n(i.FileUp,{className:`size-3.5`}),` 选择文件`]}),o.r(n.Button,{variant:`outline`,size:`sm`,onClick:B,disabled:V,className:`text-red-500`,children:[o.n(i.Eraser,{className:`size-3.5`}),` 清空`]})]})]}),d===`md2pdf`?o.n(`div`,{style:{height:u},children:o.n(s.n,{value:p,onChange:m,language:`markdown`,height:`100%`,showLineNumbersToggle:!0,showWordWrapToggle:!0})}):o.n(`div`,{className:`flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-border bg-card p-6 text-center transition-colors hover:border-primary/50 hover:bg-accent cursor-pointer`,style:{height:u},onClick:()=>O.current?.click(),onDragOver:e=>e.preventDefault(),onDrop:I,children:T?o.r(o.t,{children:[o.n(i.Loader2,{className:`size-8 animate-spin text-primary`}),o.n(`p`,{className:`text-sm text-muted-foreground`,children:`正在解析 PDF 文档…`})]}):_?o.r(o.t,{children:[o.n(i.FileText,{className:`size-8 text-primary`}),o.r(`div`,{children:[o.n(`p`,{className:`text-sm font-medium text-foreground`,children:_}),o.n(`p`,{className:`text-xs text-muted-foreground`,children:`点击重新选择文件`})]})]}):o.r(o.t,{children:[o.n(i.FileUp,{className:`size-8 text-muted-foreground`}),o.r(`div`,{children:[o.n(`p`,{className:`text-sm font-medium text-foreground`,children:`点击选择或拖拽 .pdf 文件`}),o.n(`p`,{className:`text-xs text-muted-foreground`,children:`仅提取文本内容（图片型 PDF 可能无法识别文字）`})]})]})})]}),o.r(`div`,{className:`flex flex-col gap-2`,children:[o.r(`div`,{className:`flex items-center justify-between`,children:[o.n(r.Label,{className:`text-sm font-medium`,children:d===`md2pdf`?`预览`:`Markdown 输出`}),o.n(`div`,{className:`flex gap-1.5`,children:d===`md2pdf`?o.r(o.t,{children:[o.r(n.Button,{variant:`outline`,size:`sm`,onClick:M,disabled:!h,children:[C?o.n(i.Check,{className:`size-3.5`}):o.n(i.Copy,{className:`size-3.5`}),C?`已复制`:`复制 HTML`]}),o.r(n.Button,{size:`sm`,onClick:j,children:[o.n(i.Download,{className:`size-3.5`}),`导出 PDF`]})]}):o.r(o.t,{children:[o.r(n.Button,{variant:`outline`,size:`sm`,onClick:L,disabled:!y,children:[C?o.n(i.Check,{className:`size-3.5`}):o.n(i.Copy,{className:`size-3.5`}),C?`已复制`:`复制`]}),o.r(n.Button,{variant:`outline`,size:`sm`,onClick:R,disabled:!y,children:[o.n(i.Download,{className:`size-3.5`}),` 下载 .md`]})]})})]}),d===`md2pdf`?o.n(e.t,{className:`markdown-body max-w-none overflow-y-auto overflow-x-hidden rounded-lg border border-border bg-card p-4`,style:{height:u},html:h||`<p>输入 Markdown 后这里会显示预览</p>`}):o.n(`div`,{style:{height:u},children:o.n(s.n,{value:y,readOnly:!0,language:`markdown`,height:`100%`,showLineNumbersToggle:!0,showWordWrapToggle:!0})})]})]}),d===`md2pdf`&&o.n(`p`,{className:`-mt-1 text-center text-xs text-muted-foreground`,children:`点击「导出 PDF」会打开浏览器打印窗口，在目标打印机中选择「另存为 PDF」即可保存。`})]})})})};