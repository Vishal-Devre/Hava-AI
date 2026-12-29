import { Fragment, useState, type ReactNode } from 'react'
import { CheckIcon, CopyIcon } from './Icons'
import './MarkdownContent.css'

interface MarkdownContentProps {
  content: string
  onCopyError: (msg: string) => void
}

const KEYWORDS = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'def', 'default', 'delete', 'elif', 'else', 'enum', 'export', 'extends',
  'false', 'finally', 'for', 'from', 'function', 'if', 'import', 'in',
  'interface', 'is', 'lambda', 'let', 'new', 'none', 'null', 'or', 'and',
  'not', 'pass', 'raise', 'return', 'select', 'select', 'from', 'where',
  'create', 'table', 'insert', 'into', 'values', 'update', 'set', 'join',
  'static', 'struct', 'switch', 'throw', 'true', 'try', 'type', 'typeof',
  'undefined', 'var', 'void', 'while', 'with', 'yield', 'True', 'False', 'None',
])

function highlightCode(code: string): ReactNode[] {
  const tokenPattern =
    /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b(?=\s*\()|\b[A-Za-z_][A-Za-z0-9_]*\b)/g

  const nodes: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = tokenPattern.exec(code)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(code.slice(lastIndex, match.index))
    }
    const token = match[0]
    const key = `${match.index}-${token.length}`

    if (token.startsWith('//') || token.startsWith('#') || token.startsWith('/*')) {
      nodes.push(
        <span key={key} className="tok-comment">
          {token}
        </span>,
      )
    } else if (
      token.startsWith('"') ||
      token.startsWith("'") ||
      token.startsWith('`')
    ) {
      nodes.push(
        <span key={key} className="tok-string">
          {token}
        </span>,
      )
    } else if (/^\d/.test(token)) {
      nodes.push(
        <span key={key} className="tok-number">
          {token}
        </span>,
      )
    } else if (KEYWORDS.has(token) || KEYWORDS.has(token.toLowerCase())) {
      nodes.push(
        <span key={key} className="tok-keyword">
          {token}
        </span>,
      )
    } else if (code.slice(match.index + token.length).trimStart().startsWith('(')) {
      nodes.push(
        <span key={key} className="tok-function">
          {token}
        </span>,
      )
    } else {
      nodes.push(token)
    }
    lastIndex = tokenPattern.lastIndex
  }

  if (lastIndex < code.length) {
    nodes.push(code.slice(lastIndex))
  }
  return nodes
}

function CodeBlock({
  language,
  code,
  onCopyError,
}: {
  language: string
  code: string
  onCopyError: (msg: string) => void
}) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      onCopyError('Could not copy to clipboard.')
    }
  }

  return (
    <div className="code-block">
      <div className="code-block__header">
        <span>{language}</span>
        <button type="button" className="code-block__copy" onClick={handleCopy}>
          {copied ? <CheckIcon /> : <CopyIcon />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre>
        <code>{highlightCode(code)}</code>
      </pre>
    </div>
  )
}

function renderInline(text: string): ReactNode[] {
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    const token = match[0]
    const key = `${match.index}-${token.length}`
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>)
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>)
    }
    lastIndex = pattern.lastIndex
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes
}

function renderProseBlock(text: string, blockKey: string): ReactNode[] {
  const lines = text.split(/\r?\n/)
  const nodes: ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i += 1
      continue
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/)
    if (headingMatch) {
      const level = headingMatch[1].length
      const content = renderInline(headingMatch[2])
      const key = `${blockKey}-h-${i}`
      if (level === 1) nodes.push(<h1 key={key}>{content}</h1>)
      else if (level === 2) nodes.push(<h2 key={key}>{content}</h2>)
      else if (level === 3) nodes.push(<h3 key={key}>{content}</h3>)
      else nodes.push(<h4 key={key}>{content}</h4>)
      i += 1
      continue
    }

    if (line.startsWith('> ')) {
      const quoteLines: string[] = []
      const start = i
      while (i < lines.length && lines[i].startsWith('> ')) {
        quoteLines.push(lines[i].slice(2))
        i += 1
      }
      nodes.push(
        <blockquote key={`${blockKey}-q-${start}`}>
          {renderInline(quoteLines.join('\n'))}
        </blockquote>,
      )
      continue
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: ReactNode[] = []
      const start = i
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(
          <li key={`${blockKey}-ul-${i}`}>
            {renderInline(lines[i].replace(/^\s*[-*]\s+/, ''))}
          </li>,
        )
        i += 1
      }
      nodes.push(<ul key={`${blockKey}-ul-wrap-${start}`}>{items}</ul>)
      continue
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: ReactNode[] = []
      const start = i
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(
          <li key={`${blockKey}-ol-${i}`}>
            {renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''))}
          </li>,
        )
        i += 1
      }
      nodes.push(<ol key={`${blockKey}-ol-wrap-${start}`}>{items}</ol>)
      continue
    }

    const paraLines: string[] = []
    const start = i
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !lines[i].startsWith('> ') &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i])
      i += 1
    }
    nodes.push(
      <p key={`${blockKey}-p-${start}`}>
        {paraLines.map((pLine, idx) => (
          <Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(pLine)}
          </Fragment>
        ))}
      </p>,
    )
  }

  return nodes
}

export function MarkdownContent({ content, onCopyError }: MarkdownContentProps) {
  const parts: ReactNode[] = []
  const fencePattern = /```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let blockIdx = 0

  while ((match = fencePattern.exec(content)) !== null) {
    if (match.index > lastIndex) {
      parts.push(...renderProseBlock(content.slice(lastIndex, match.index), `b${blockIdx++}`))
    }
    parts.push(
      <CodeBlock
        key={`code-${blockIdx++}`}
        language={match[1] || 'code'}
        code={match[2].replace(/\n$/, '')}
        onCopyError={onCopyError}
      />,
    )
    lastIndex = fencePattern.lastIndex
  }

  if (lastIndex < content.length) {
    parts.push(...renderProseBlock(content.slice(lastIndex), `b${blockIdx}`))
  }

  return <div className="markdown-body">{parts.length > 0 ? parts : content}</div>
}
