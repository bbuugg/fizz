import { useId } from 'react'
import type { Outfit } from './life'
import type { Pose } from './pose'
import { accents } from './three/outfits'

/** 无 WebGL 时使用同一套狐耳、花簪、白衣和披帛配色。 */
export function Fox({ pose, outfit }: { pose: Pose; outfit: Outfit }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const paint = (key: string) => `url(#${id}-${key})`
  const accent = `#${accents[outfit].toString(16).padStart(6, '0')}`
  const closed = pose === 'sleep' || pose === 'pet' || pose === 'eat'
  return <svg viewBox="0 0 200 208" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
    <defs>
      <linearGradient id={`${id}-hair`} x2=".8" y2="1">
        <stop stopColor="#f8f8f9"/><stop offset=".42" stopColor="#e7e7ea"/><stop offset="1" stopColor="#b7b8bd"/>
      </linearGradient>
      <linearGradient id={`${id}-tail`} x2=".8" y2="1">
        <stop stopColor="#fff9f4"/><stop offset=".42" stopColor="#e1e6ff"/><stop offset="1" stopColor="#8596c4"/>
      </linearGradient>
      <linearGradient id={`${id}-silk`} x2="1" y2=".2">
        <stop stopColor="#c6cdeb"/><stop offset=".5" stopColor="#fff"/><stop offset="1" stopColor="#cccfe9"/>
      </linearGradient>
      <radialGradient id={`${id}-face`}><stop stopColor="#ffe4d8"/><stop offset="1" stopColor="#ffd7cb"/></radialGradient>
      <linearGradient id={`${id}-iris`} x2="0" y2="1"><stop stopColor="#233347"/><stop offset=".65" stopColor="#427c93"/><stop offset="1" stopColor="#95d1d3"/></linearGradient>
    </defs>
    <ellipse className="wc-shadow" cx="98" cy="196" rx="45" ry="6" fill="#2c173733"/>
    <g className="wc-fox" stroke="#7885ad" strokeWidth=".85" fill={paint('silk')}>
      <g className="wc-tail">
        <path fill={paint('tail')} d="M91 156C9 173 5 94 43 59Q35 80 54 87L50 77Q74 89 66 113Q70 138 91 133Z"/>
      </g>
      <path fill={paint('hair')} d="M78 48Q135 4 150 82Q168 112 196 106Q182 121 158 111L183 129Q134 130 119 94L127 139L86 112Z"/>
      {[-1,1].map(side => <g key={side} className={side === 1 ? 'wc-foot-r' : 'wc-foot-l'}>
        <path fill={paint('face')} stroke="#bd8582" transform={`translate(${96 + side * 10} 141) scale(${side} 1)`} d="M-6 0H6L5 14Q8 23 3 43L4 48Q12 53 8 55H-3Q-6 54 -3 47L-5 24Z"/>
      </g>)}
      <g className="wc-body">
        <path fill={accent} d="M71 103Q41 120 39 174L63 160L71 137H121L136 168L157 176Q156 132 123 102Z"/>
        <path d="M75 104H118L133 144Q98 156 57 143Z"/>
        <path fill={accent} d="M57 142Q93 154 133 143L135 149Q94 161 55 148Z"/>
        <path d="M88 67H105L124 81L134 113L116 118H75L58 109L69 82Z"/>
        <path d="M85 69L98 81L86 114M108 69L98 81" fill="none" stroke="#c18b48" strokeWidth="1.5"/>
        {[81,91,101].map((y,i) => <path key={y} transform={`translate(${98-i*3} ${y})`} d="M0 0Q-9 -4 -5 1L5 -1Q8 3 0 0" stroke="#bd7730" fill="none"/>) }
        <path d="M73 110L118 111V122L72 121Z" stroke="#ca9352"/>
        <circle cx="94" cy="116" r="4" fill="#efc178" stroke="#b4773c"/>
        <path d="M62 98Q42 109 49 136L76 117L70 97Z M123 97Q149 105 143 144L106 132L113 100Z"/>
        <path d="M60 115L52 131M120 126L140 136" fill="none" stroke={accent} strokeWidth="8"/>
        <path d="M67 82L89 153" stroke="#392437" strokeWidth="3"/><path d="M67 82L74 104" stroke="#d7ac69" strokeWidth="3.5"/>
        <ellipse fill="#ffdbcd" cx="73" cy="107" rx="6" ry="8"/>
        <path d="M119 107L84 122L88 139Q115 142 134 127"/>
        <ellipse fill="#ffdbcd" cx="84" cy="129" rx="6" ry="7"/>
      </g>
      <g className="wc-head">
        <g transform="rotate(-9 95 57)">
          <path fill={paint('hair')} d="M66 50Q60 27 92 22Q127 16 127 57L117 81L72 66Z"/>
          {[-1,1].map(side => <g key={side} transform={side === 1 ? 'translate(190 0) scale(-1 1)' : undefined}>
            <g className={side === 1 ? 'wc-ear wc-ear-right' : 'wc-ear'}>
              <path d="M69 38Q58 24 60 7Q79 12 88 29Z"/><path d="M70 32L64 13L81 27Z" fill="#d9a9b9" stroke="none"/>
            </g>
          </g>)}
          <path fill={paint('face')} stroke="#b78c7e" d="M70 46C70 30 80 25 94 25C108 25 118 31 118 46Q118 57 113 63C109 68 98 75 94 75C90 75 79 68 75 63Q70 57 70 46Z"/>
          {[-1,1].map(side => <g key={side} transform={`translate(${94 + side * 10.5} 52) scale(${side} 1)`}>
            <path d="M-5 -6Q0 -9 5 -7" stroke="#8d6d6f" fill="none"/>
            <ellipse cx="3.7" cy="7" rx="3.6" ry="1.2" fill="#d8896d28" stroke="none"/>
            <g transform="scale(.92 .72)">
            <g className="wc-eye" stroke="#302838">
              {closed ? <path d={pose === 'pet' ? 'M-6 1Q0 -5 6 0' : 'M-6 0Q0 4 6 -1'} fill="none" strokeWidth="1.4"/> : <>
                <path d="M-6.8 0C-5 -7 3 -8 6.7 -1C5 6 -4 7 -6.8 0Z" fill="#fff9ef" stroke="#795563"/>
                <g className="wc-pupil" stroke="none">
                  <ellipse rx="4.1" ry="4.9" fill={paint('iris')}/><ellipse rx="2.3" ry="3.2" fill="#202a3e"/>
                  <circle cx={-side * 1.45} cy="-2.3" r="1.3" fill="white"/><circle cx={side * 1.8} cy="1.9" r=".65" fill="#e7ffff"/>
                </g>
                <path d="M-6.8 0C-5 -7 3 -8 6.7 -1L8 -3" fill="none" strokeWidth="1.5"/>
              </>}
            </g>
            </g>
            <path d="M20 4V15" stroke="#daa755"/><path d="M20 15V22" stroke="#b92f42" strokeWidth="2"/>
          </g>)}
          <path d="M94 58L93 61L95 61.5" stroke="#9f6756" fill="none"/>
          {pose === 'eat' ? <ellipse cx="94" cy="68" rx="2.7" ry="1.9" fill="#693d48" stroke="none"/> :
            <path d={pose === 'pet' ? 'M90 67Q94 72 99 66' : 'M91.5 67Q94 69 97 66.5'} stroke="#855153" fill="none"/>}
          <path fill={paint('hair')} d="M69 66C58 48 64 25 82 22C104 15 130 26 122 60C120 51 116 42 108 36Q110 44 111 46Q96 45 88 34Q90 41 92 44Q84 42 79 39C73 45 69 55 69 66Z"/>
          <g transform="translate(118 35)" fill="white">{[0,60,120,180,240,300].map(a => <ellipse key={a} transform={`rotate(${a})`} cy="-5" rx="3" ry="5"/>)}<circle r="3" fill="#eac584"/></g>
        </g>
      </g>
      {pose === 'pet' && <path className="wc-love" fill="#ed6180" d="M137 46C110 24 135 25 137 32C143 23 162 28 137 46"/>}
      {pose === 'eat' && <ellipse className="wc-treat" cx="90" cy="69" rx="10" ry="5" fill="#91b4d1"/>}
      {pose === 'paw' && <ellipse className="wc-wave" cx="131" cy="88" rx="7" ry="12" fill="#ffdbcd"/>}
      {(pose === 'ball' || pose === 'dance') && <circle className="wc-ball" cx="158" cy="175" r="14" fill={accent}/>}
    </g>
  </svg>
}
