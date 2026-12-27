require("./rolldown-runtime-54aZLpaQ.js");const e=require("./MonacoEditor-D14FWQzd.js"),t=require("./utils-BoUwLAWd.js");let n=require("@fizz/ui/button"),r=require("@fizz/ui/label");require("./utils-CVlqMCtV.js");let i=require("lucide-react");const a=require("./marked_esm-TEDIAcWv.js"),o=require("./jsx-runtime-B68C7JjI.js"),s=require("./turndown_browser_es-C0QLvT8u.js");var c=`# Example Title

This is a **bold** text and *italic* text.

## Subtitle

- List item 1
- List item 2
- List item 3

[This is a link](https://example.com)

\`\`\`javascript
function hello() {
  console.log("Hello, world!");
}
\`\`\`

> This is a quote

---

| Header 1 | Header 2 |
|----------|----------|
| Cell 1   | Cell 2   |
| Cell 3   | Cell 4   |
`,l=`<h1>Example Title</h1>
<p>This is a <strong>bold</strong> text and <em>italic</em> text.</p>

<h2>Subtitle</h2>

<ul>
  <li>List item 1</li>
  <li>List item 2</li>
  <li>List item 3</li>
</ul>

<p><a href="https://example.com">This is a link</a></p>

<pre><code class="language-javascript">function hello() {
  console.log("Hello, world!");
}</code></pre>

<blockquote><p>This is a quote</p></blockquote>

<hr />

<table>
  <thead><tr><th>Header 1</th><th>Header 2</th></tr></thead>
  <tbody>
    <tr><td>Cell 1</td><td>Cell 2</td></tr>
    <tr><td>Cell 3</td><td>Cell 4</td></tr>
  </tbody>
</table>`,u=`420px`;exports.default=function(){let[d,f]=o.v(`md2html`),[p,m]=o.v(``),[h,g]=o.v(``),[_,v]=o.v(null),[y,b]=o.v(!1);return o.p(()=>{if(!p.trim())g(``),v(null);else try{if(d===`md2html`){let e=a.t.parse(p,{async:!1});g(e)}else{let e=new s.t({headingStyle:`atx`,codeBlockStyle:`fenced`});g(e.turndown(p))}v(null)}catch(e){v(e instanceof Error?e.message:`转换失败`),g(``)}},[p,d]),o.n(o.t,{children:o.n(`div`,{children:o.r(`div`,{className:`max-w-6xl mx-auto px-4 py-6 space-y-4`,children:[_&&o.n(`div`,{className:`rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-600`,children:_}),o.r(`div`,{className:`grid gap-4 lg:grid-cols-2 items-start`,children:[o.r(`div`,{className:`space-y-2`,children:[o.r(`div`,{className:`flex items-center justify-between`,children:[o.n(`div`,{className:`flex items-center gap-2`,children:o.r(`div`,{className:`inline-flex rounded-md border border-border p-0.5`,children:[o.n(`button`,{className:t.t(`rounded px-2.5 py-0.5 text-xs font-medium transition-colors`,d===`md2html`?`bg-primary text-white`:`text-muted-foreground hover:bg-accent`),onClick:()=>f(`md2html`),children:`MD → HTML`}),o.n(`button`,{className:t.t(`rounded px-2.5 py-0.5 text-xs font-medium transition-colors`,d===`html2md`?`bg-primary text-white`:`text-muted-foreground hover:bg-accent`),onClick:()=>f(`html2md`),children:`HTML → MD`})]})}),o.r(`div`,{className:`flex gap-1.5`,children:[o.n(n.Button,{variant:`outline`,size:`sm`,onClick:()=>{f(e=>e===`md2html`?`html2md`:`md2html`),m(h),g(``),v(null)},title:`交换`,children:o.n(i.ArrowLeftRight,{className:`size-3.5`})}),o.r(n.Button,{variant:`outline`,size:`sm`,onClick:()=>{m(d===`md2html`?c:l),g(``),v(null)},children:[o.n(i.Star,{className:`size-3.5`}),` 示例`]}),o.r(n.Button,{variant:`outline`,size:`sm`,onClick:()=>{m(``),g(``),v(null)},disabled:!p&&!h,className:`text-red-500`,children:[o.n(i.Trash2,{className:`size-3.5`}),` 清空`]})]})]}),o.n(`div`,{style:{height:u},children:o.n(e.n,{value:p,onChange:m,language:d===`md2html`?`markdown`:`html`,height:`100%`})})]}),o.r(`div`,{className:`space-y-2`,children:[o.r(`div`,{className:`flex items-center justify-between`,children:[o.n(r.Label,{className:`text-sm font-medium`,children:d===`md2html`?`HTML 输出`:`Markdown 输出`}),o.n(`div`,{className:`flex gap-1.5`,children:o.r(n.Button,{variant:`outline`,size:`sm`,onClick:()=>{h&&(navigator.clipboard.writeText(h),b(!0),setTimeout(()=>b(!1),1500))},disabled:!h,children:[y?o.n(i.Check,{className:`size-3.5`}):o.n(i.Copy,{className:`size-3.5`}),y?`已复制`:`复制`]})})]}),o.n(`div`,{style:{height:u},children:o.n(e.n,{value:h,readOnly:!0,language:d===`md2html`?`html`:`markdown`,height:`100%`})})]})]})]})})})};