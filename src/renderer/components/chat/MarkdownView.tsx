import { useMemo, useState } from 'react'
import type { Block, Inline } from '@shared/markdown'
import { parseMarkdown } from '@shared/markdown'
import { copyText } from '../../lib/clipboard'
import { highlightSource } from '../../lib/codeHighlight'
import { openInChart } from '../../lib/openInChart'
import { workspace } from '../../services'

function Inlines({ items }: { items: Inline[] }) {
  return (
    <>
      {items.map((item, i) => {
        if (item.type === 'code') return <code key={i} className="rounded bg-bg px-1 py-0.5 font-mono text-[12px]">{item.text}</code>
        if (item.type === 'strong') return <strong key={i}>{item.text}</strong>
        if (item.type === 'em') return <em key={i}>{item.text}</em>
        if (item.type === 'link') {
          return (
            <button
              key={i}
              className="text-accent underline"
              onClick={() => void workspace.openExternal(item.href)}
            >
              {item.text}
            </button>
          )
        }
        if (item.type === 'file') {
          return (
            <button
              key={i}
              className="text-accent underline"
              onClick={() => void openInChart(item.path, item.line)}
            >
              {item.text}
            </button>
          )
        }
        return <span key={i}>{item.text}</span>
      })}
    </>
  )
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const lines = text.split('\n')
  const [open, setOpen] = useState(lines.length <= 30)
  const shown = open ? lines : lines.slice(0, 30)
  const colored = useMemo(() => highlightSource(lang, shown.join('\n')), [lang, shown])
  const [copied, setCopied] = useState(false)
  return (
    <div className="my-2 overflow-hidden rounded border border-border bg-bg" data-testid="code-block">
      <div className="flex items-center justify-between border-b border-border px-2 py-1 text-[10px] uppercase tracking-wide text-muted">
        <span>{lang || 'text'}</span>
        <button
          className="rounded px-1.5 py-0.5 hover:bg-hover"
          onClick={() => {
            void copyText(text).then((ok) => {
              if (ok) {
                setCopied(true)
                setTimeout(() => setCopied(false), 1200)
              }
            })
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto px-2 py-1.5 font-mono text-[12px] leading-5">
        {colored.map((toks, i) => (
          <div key={i}>
            {toks.length === 0 ? ' ' : toks.map((t, j) => (
              <span key={j} className={t.kind === 'plain' ? undefined : `tok-${t.kind}`}>{t.text}</span>
            ))}
          </div>
        ))}
      </pre>
      {lines.length > 30 && (
        <button className="w-full border-t border-border px-2 py-1 text-left text-[11px] text-accent hover:bg-hover" onClick={() => setOpen((v) => !v)}>
          {open ? 'Collapse' : `Show all (${lines.length} lines)`}
        </button>
      )}
    </div>
  )
}

function BlockView({ block }: { block: Block }) {
  if (block.type === 'heading') {
    const Tag = block.level <= 2 ? 'h3' : 'h4'
    return <Tag className="mb-1 mt-2 font-semibold"><Inlines items={block.inlines} /></Tag>
  }
  if (block.type === 'quote') {
    return <blockquote className="my-1 border-l-2 border-border pl-2 text-muted"><Inlines items={block.inlines} /></blockquote>
  }
  if (block.type === 'list') {
    const List = block.ordered ? 'ol' : 'ul'
    return (
      <List className={`my-1 pl-5 ${block.ordered ? 'list-decimal' : 'list-disc'}`}>
        {block.items.map((item, i) => (
          <li key={i}>
            {item.task ? <span className="mr-1">{item.checked ? '☑' : '☐'}</span> : null}
            <Inlines items={item.inlines} />
          </li>
        ))}
      </List>
    )
  }
  if (block.type === 'code') return <CodeBlock lang={block.lang} text={block.text} />
  if (block.type === 'table') {
    return (
      <div className="my-2 overflow-x-auto">
        <table className="border-collapse text-[12px]">
          <thead>
            <tr>{block.header.map((c, i) => <th key={i} className="border border-border px-2 py-1 text-left">{c}</th>)}</tr>
          </thead>
          <tbody>
            {block.rows.map((row, r) => (
              <tr key={r}>{row.map((c, i) => <td key={i} className="border border-border px-2 py-1">{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
  if (block.type === 'hr') return <hr className="my-2 border-border" />
  return <p className="my-1 whitespace-pre-wrap"><Inlines items={block.inlines} /></p>
}

export function MarkdownView({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  return (
    <div className="text-[13px] leading-5">
      {blocks.map((block, i) => <BlockView key={i} block={block} />)}
    </div>
  )
}
