import { memo } from 'react'

/** 番茄的轮廓同时是自动穿透的命中区，阴影和星星不挡住桌面。 */
export const Tomato = memo(function Tomato({ resting, done }: { resting: boolean; done: boolean }) {
  return <svg className="pomo-art" viewBox="0 0 300 330" aria-hidden="true">
    <defs>
      <radialGradient id="pomo-red" cx="37%" cy="22%" r="79%">
        <stop stopColor="#ff9165"/><stop offset=".48" stopColor="#ff5948"/>
        <stop offset=".86" stopColor="#ee3e3b"/><stop offset="1" stopColor="#c92736"/>
      </radialGradient>
      <linearGradient id="pomo-leaf" x2=".35" y2="1">
        <stop stopColor="#d5ee67"/><stop offset="1" stopColor="#60bb52"/>
      </linearGradient>
    </defs>
    <ellipse cx="150" cy="300" rx="104" ry="14" fill="#511420" opacity=".15"/>
    <g stroke="#762131" strokeWidth="4" strokeLinejoin="round">
      <path className="pomo-skin" fill="url(#pomo-red)" d="M150 62C72 26 13 78 12 165C10 246 59 305 150 296C241 305 290 246 288 165C287 78 228 26 150 62Z"/>
      <path fill="none" stroke="#ffb09a" strokeWidth="7" strokeLinecap="round" d="M34 128Q39 105 54 92M64 83l4-2"/>
      <path fill="none" stroke="#ffe1b9" strokeWidth="3" strokeLinecap="round" d="M50 106l-4 7"/>
      <path fill="#a72732" opacity=".35" stroke="none" d="M75 66Q124 48 150 69Q193 49 225 66L183 85L161 78L132 95L120 77Z"/>
      <g className="pomo-sprout" stroke="#305833" fill="url(#pomo-leaf)">
        <path d="M143 56Q145 32 157 13Q166 4 176 16L180 23Q163 28 158 56Z"/>
        <path d="M150 55Q117 26 81 36Q98 41 111 56Q84 56 67 77Q109 70 131 67Q128 80 128 88Q151 81 158 66Q182 81 219 76Q216 68 194 58Q215 45 226 44Q192 28 150 55Z"/>
        <path fill="none" stroke="#ebff99" strokeWidth="3" strokeLinecap="round" d="M98 67L125 61M168 55Q185 46 198 46M155 32L162 21"/>
      </g>
    </g>
    <g fill="#ffb29b">
      <ellipse cx="83" cy="127" rx="16" ry="8"/><ellipse cx="217" cy="127" rx="16" ry="8"/>
    </g>
    {[105, 195].map(x => <g key={x} transform={`translate(${x} 111)`}>
      {done || resting ? <path d={done ? 'M-10 4Q0 -11 10 4' : 'M-10 0Q0 10 10 0'} fill="none" stroke="#51232b" strokeWidth="5" strokeLinecap="round"/>
        : <g className="pomo-eye"><ellipse rx="8.5" ry="12.5" fill="#51232b"/><circle cx="-2" cy="-5" r="3.4" fill="white"/><circle cx="3" cy="5" r="1.8" fill="#ffbf94"/></g>}
    </g>)}
    <g stroke="#51232b" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
      {done ? <path fill="#ffad94" d="M135 117H165Q162 136 150 136T135 117Z"/>
        : resting ? <ellipse cx="150" cy="124" rx="5" ry="4" fill="#9c3340"/>
        : <path fill="none" d="M139 120Q143 129 150 121Q157 129 161 120"/>}
    </g>
    {resting && !done && <text className="pomo-snooze" x="235" y="98" fill="#fff7d8" fontSize="19" fontWeight="900">zZ</text>}
    {done && <g className="pomo-stars" fill="#ffed79" stroke="#9b530f" strokeWidth="2.5">
      <path d="M41 35L46 51L61 56L46 62L41 78L35 62L20 56L35 51Z"/>
      <path d="M253 24L259 40L275 46L259 52L253 68L247 52L231 46L247 40Z"/>
    </g>}
  </svg>
})
