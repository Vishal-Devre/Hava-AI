import { CodeIcon, CompassIcon, FileIcon, SparkleIcon } from './Icons'
import { GlassCard, GlassButton } from './GlassPrimitives'
import './WelcomeScreen.css'

const SUGGESTED_PROMPTS = [
  {
    icon: CompassIcon,
    title: 'Explain a complex concept',
    subtitle: 'Break down a difficult topic into clear steps',
    prompt: 'Explain a complex technical concept clearly with a practical example.',
  },
  {
    icon: SparkleIcon,
    title: 'Help me build an AI project',
    subtitle: 'Design architecture, APIs, and next steps',
    prompt: 'Help me design an AI project architecture and break down the implementation steps.',
  },
  {
    icon: FileIcon,
    title: 'Analyse a document',
    subtitle: 'Extract key insights, skills, or summaries',
    prompt: 'Summarise my resume and highlight my technical skills and key projects.',
  },
  {
    icon: CodeIcon,
    title: 'Write or improve code',
    subtitle: 'Refactor, debug, or optimize a snippet',
    prompt: 'Help me write clean, maintainable code or review a snippet I paste next.',
  },
]

interface WelcomeScreenProps {
  onSelectPrompt: (prompt: string) => void
}

export function WelcomeScreen({ onSelectPrompt }: WelcomeScreenProps) {
  return (
    <div className="welcome">
      <GlassCard className="welcome__mark" aria-hidden="true">
        H
      </GlassCard>
      <h2>How can I help you today?</h2>
      <p className="welcome__subtitle">
        Ask anything. Explore ideas. Build something useful.
      </p>
      <div className="prompt-grid" aria-label="Suggested prompts">
        {SUGGESTED_PROMPTS.map((item) => {
          const Icon = item.icon
          return (
            <GlassButton
              key={item.title}
              type="button"
              className="prompt-card"
              onClick={() => onSelectPrompt(item.prompt)}
            >
              <span className="prompt-card__icon" aria-hidden="true">
                <Icon />
              </span>
              <span className="prompt-card__copy">
                <strong>{item.title}</strong>
                <small>{item.subtitle}</small>
              </span>
            </GlassButton>
          )
        })}
      </div>
    </div>
  )
}
