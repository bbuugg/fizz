import { useEffect, useRef, useState } from 'react'
import { Check, LoaderCircle, LockKeyhole } from 'lucide-react'
import { InputOTP } from './input-otp'
import './otp-pill.css'

export type OtpPhase = 'input' | 'verifying' | 'error' | 'success'

/** 六格共用一个输入框，焦点、选区、自动填充和键盘操作都交给 input-otp。 */
export function OtpPill({ id, name, phase, labels, onEdit, onComplete }: {
  id: string
  name: string
  phase: OtpPhase
  labels: { enter: string; verifying: string; success: string }
  onEdit: () => void
  onComplete?: (form: HTMLFormElement) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const pending = phase === 'verifying' || phase === 'success'
  const status = pending ? labels[phase] : ''
  useEffect(() => {
    if (phase !== 'error') return
    setValue('')
    input.current?.focus({ preventScroll: true })
  }, [phase])
  return (
    <div className="otp-pill" data-phase={phase} data-filled={!!value}>
      <InputOTP
        ref={input} id={id} name={name} required minLength={6} maxLength={6}
        autoComplete="one-time-code" inputMode="numeric" pattern="^[0-9]*$"
        value={value} readOnly={pending} aria-invalid={phase === 'error'}
        pasteTransformer={text => {
          const digits = text.replace(/\s/g, '')
          // 完整粘贴替换已有的部分输入，避免拼接后截断并自动提交错误口令。
          if (/^[0-9]{6}$/.test(digits)) input.current?.select()
          return digits.length > 6 ? '' : digits
        }}
        onChange={next => {
          if (pending) return
          setValue(next)
          onEdit()
        }}
        onComplete={() => {
          const form = input.current?.form
          if (form && !pending) onComplete?.(form)
        }}
        onKeyDown={event => {
          if (event.key !== 'Escape' || pending) return
          event.preventDefault()
          event.stopPropagation()
          setValue('')
          onEdit()
          event.currentTarget.blur()
        }}
        containerClassName="otp-pill-field"
        render={({ slots }) => (
          <div className="otp-pill-cells" aria-hidden="true" dir="ltr">
            {slots.map(({ char, isActive, hasFakeCaret }, index) => (
              <div key={index} className="otp-pill-cell" data-active={isActive}>
                {char && <span key={char}>{char}</span>}
                {hasFakeCaret && <i />}
              </div>
            ))}
          </div>
        )}
      />
      <div className="otp-pill-label" aria-hidden="true">
        {phase === 'success' ? <Check /> : phase === 'verifying' ? <LoaderCircle /> : <LockKeyhole />}
        {status || labels.enter}
      </div>
      <span role="status" className="sr-only">{status}</span>
    </div>
  )
}
