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
        <stop stopColor="#fff9f4"/><stop offset=".42" stopColor="#e1e6ff"/><stop offset="1" stopColor="#8596c4"/>
      </linearGradient>
      <linearGradient id={`${id}-silk`} x2="1" y2=".2">
        <stop stopColor="#c6cdeb"/><stop offset=".5" stopColor="#fff"/><stop offset="1" stopColor="#cccfe9"/>
      </linearGradient>
      <radialGradient id={`${id}-face`}><stop stopColor="#fff4e9"/><stop offset="1" stopColor="#f1bfc0"/></radialGradient>
    </defs>
    <ellipse className="wc-shadow" cx="98" cy="196" rx="45" ry="6" fill="#2c173733"/>
    <g className="wc-fox" stroke="#7885ad" strokeWidth=".85" fill={paint('silk')}>
      <g className="wc-tail">
        <path fill={paint('hair')} d="M91 156C9 173 5 94 43 59Q35 80 54 87L50 77Q74 89 66 113Q70 138 91 133Z"/>
      </g>
      <path fill={paint('hair')} d="M78 48Q135 4 150 82Q168 112 196 106Q182 121 158 111L183 129Q134 130 119 94L127 139L86 112Z"/>
      {[-1,1].map(side => <g key={side} className={side === 1 ? 'wc-foot-r' : 'wc-foot-l'}>
        <path transform={`translate(${96 + side * 10} 149)`} d="M-6 0H7L4 36Q12 50 -7 46L-4 38Z"/>
      </g>)}
      <g className="wc-body">
        <path fill={accent} d="M71 103Q41 120 39 174L63 160L71 137H121L136 168L157 176Q156 132 123 102Z"/>
        <path d="M75 104H118L133 164Q98 176 57 163Z"/>
        <path fill={accent} d="M57 162Q93 174 133 163L135 169Q94 181 55 168Z"/>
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
          <path fill={paint('face')} d="M70 43Q92 13 118 43L114 62Q101 76 93 76Q77 72 72 60Z"/>
          {[-1,1].map(side => <g key={side} transform={`translate(${94 + side * 11} 53) scale(${side} 1)`}>
            <g className="wc-eye" stroke="#452b4a">
              {closed ? <path d="M-7 0Q0 4 8 -1" fill="none"/> : <>
                <path d="M-7 1Q0 -6 8 -2Q2 5 -7 1" fill="#fff"/>
                <circle className="wc-pupil" r="3" fill="#5683ac"/><circle r="1.6" fill="#141734"/><circle cx="1" cy="-1" r=".9" fill="white" stroke="none"/>
                <path d="M-7 1Q-1 -5 9 -3" fill="none" strokeWidth="1.5"/>
              </>}
            </g>
            <path d="M22 4V15" stroke="#daa755"/><path d="M22 15V22" stroke="#b92f42" strokeWidth="2"/>
          </g>)}
          <path d="M91 61L94 62M87 66Q94 69 100 65" stroke="#b64761" fill="none"/>
          <path fill={paint('hair')} d="M70 72Q52 24 91 21Q126 17 123 62L114 47L113 57L104 36L105 47L91 45L86 34L87 46L76 45Z"/>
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
