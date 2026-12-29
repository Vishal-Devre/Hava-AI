import { Children, isValidElement, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import type { ElementContent, Root } from 'hast'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import python from 'highlight.js/lib/languages/python'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import { createLowlight } from 'lowlight'
import remarkGfm from 'remark-gfm'
import { visit } from 'unist-util-visit'
import { CheckIcon, CopyIcon } from './Icons'
import './MarkdownContent.css'

interface MarkdownContentProps {
  content: string
  onCopyError: (msg: string) => void
}

const CODE_LANGUAGES = {
  bash,
  css,
  javascript,
  js: javascript,
  jsx: javascript,
  json,
  python,
  py: python,
  sh: bash,
  shell: bash,
  sql,
  typescript,
  ts: typescript,
  tsx: typescript,
  xml,
  html: xml,
}
const lowlight = createLowlight(CODE_LANGUAGES)

function getHastText(nodes: ElementContent[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return node.value
      if (node.type === 'element') return getHastText(node.children)
      return ''
    })
    .join('')
}

function highlightCodeBlocks() {
  return (tree: Root) => {
    visit(tree, 'element', (node, _index, parent) => {
      if (node.tagName !== 'code' || parent?.type !== 'element' || parent.tagName !== 'pre') {
        return
      }

      const classes = Array.isArray(node.properties.className)
        ? node.properties.className.filter((name): name is string => typeof name === 'string')
        : []
      const language = classes
        .find((name) => name.startsWith('language-'))
        ?.slice('language-'.length)
      if (!language || !lowlight.registered(language)) return

      const highlighted = lowlight.highlight(language, getHastText(node.children))
      node.properties.className = [...classes, 'hljs']
      node.children = highlighted.children.filter(
        (child): child is ElementContent => child.type !== 'doctype',
      )
    })
  }
}

function getTextContent(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(getTextContent).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return getTextContent(node.props.children)
  }
  return ''
}

function CodeBlock({
  code,
  className,
  children,
  onCopyError,
}: {
  code: string
  className?: string
  children: ReactNode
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

  const language = className?.match(/\blanguage-([\w+-]+)/)?.[1] || 'code'

  return (
    <div className="code-block">
      <div className="code-block__header">
        <span>{language}</span>
        <button
          type="button"
          className="code-block__copy"
          aria-label={copied ? 'Code copied' : 'Copy code'}
          onClick={handleCopy}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre>
        <code className={className}>{children}</code>
      </pre>
    </div>
  )
}

function safeHref(href?: string): string | undefined {
  if (!href) return undefined
  if (href.startsWith('#')) return href

  try {
    const url = new URL(href, 'https://hava.invalid')
    if (url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:') {
      return href
    }
  } catch {
    return undefined
  }
  return undefined
}

const markdownComponents: Components = {
  table({ children }) {
    return (
      <div className="markdown-table-wrap">
        <table>{children}</table>
      </div>
    )
  },
  a({ href, children }) {
    const safeUrl = safeHref(href)
    if (!safeUrl) return <span className="markdown-link-disabled">{children}</span>
    const isExternal = /^https?:\/\//i.test(safeUrl)
    return (
      <a href={safeUrl} rel={isExternal ? 'noopener noreferrer' : undefined} target={isExternal ? '_blank' : undefined}>
        {children}
      </a>
    )
  },
}

export function MarkdownContent({ content, onCopyError }: MarkdownContentProps) {
  const components: Components = {
    ...markdownComponents,
    pre({ children }) {
      const codeElement = Children.toArray(children).find((child) =>
        isValidElement<{ className?: string; children?: ReactNode }>(child),
      )
      if (!isValidElement<{ className?: string; children?: ReactNode }>(codeElement)) {
        return <pre>{children}</pre>
      }

      const highlightedCode = codeElement.props.children
      return (
        <CodeBlock
          code={getTextContent(highlightedCode)}
          className={codeElement.props.className}
          onCopyError={onCopyError}
        >
          {highlightedCode}
        </CodeBlock>
      )
    },
  }

  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[highlightCodeBlocks]}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
