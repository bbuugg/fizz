import { useId } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import type { AgentEnvRow } from '@fizz/agent-kit/shared/lib/agent-env'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function AgentEnvFields({ rows, onChange, hint }: {
  rows: AgentEnvRow[]
  onChange: (rows: AgentEnvRow[]) => void
  hint: string
}) {
  const t = useT()
  const uid = useId()
  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={`${uid}-hint`}>
      <legend>{t('环境变量')}</legend>
      <p id={`${uid}-hint`} className="text-xs text-muted-foreground">{hint}</p>
      {rows.map((row, i) => (
        <div key={i} className="flex items-end gap-1">
          <div className="min-w-0 flex-1">
            <label htmlFor={`${uid}-k${i}`}>{t('变量名')} {i + 1}</label>
            <Input
              variant="muted"
              name={`key${i}`}
              required
              readOnly={row.saved}
              id={`${uid}-k${i}`}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={row.key}
              onChange={(e) => onChange(rows.map((v, j) => i === j ? { ...v, key: e.target.value } : v))}
            />
          </div>
          <div className="min-w-0 flex-1">
            <label htmlFor={`${uid}-v${i}`}>{t('变量值')} {i + 1}</label>
            <Input
              variant="muted"
              name={`value${i}`}
              required={!row.saved}
              type="password"
              autoComplete="new-password"
              id={`${uid}-v${i}`}
              value={row.value}
              onChange={(e) => onChange(rows.map((v, j) => i === j ? { ...v, value: e.target.value } : v))}
            />
          </div>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`${t('删除')} ${row.key || i + 1}`}
            onClick={() => onChange(rows.filter((_, j) => i !== j))}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => onChange([...rows, { key: '', value: '', saved: false }])}
      >
        <Plus aria-hidden />
        {t('添加环境变量')}
      </Button>
    </fieldset>
  )
}
