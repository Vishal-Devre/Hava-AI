import './WelcomeScreen.css'

const SUGGESTED_PROMPTS = [
  {
    title: 'Plan my week',
    subtitle: 'Build a calm, realistic schedule',
    prompt: 'Help me structure a plan for a focused week.',
  },
  {
    title: 'Explain a concept',
    subtitle: 'Learn with clear examples',
    prompt: 'Explain this topic simply, then give me an example.',
  },
  {
    title: 'Refine a draft',
    subtitle: 'Make writing clearer and stronger',
    prompt: 'Help me improve this draft while keeping my voice.',
  },
  {
    title: 'Explore ideas',
    subtitle: 'Find a thoughtful next step',
    prompt: 'Give me three practical approaches to solve a difficult problem.',
  },
]

interface WelcomeScreenProps {
  onSelectPrompt: (prompt: string) => void
}

export function WelcomeScreen({ onSelectPrompt }: WelcomeScreenProps) {
  return (
    <div className="welcome">
      <div className="welcome__mark" aria-hidden="true">
        H
      </div>
      <p className="eyebrow">Hava AI</p>
      <h2>How can I help you think today?</h2>
      <p>
        Start a conversation, explore an idea, or turn a rough thought into a clear next step.
      </p>
      <div className="prompt-grid" aria-label="Suggested prompts">
        {SUGGESTED_PROMPTS.map((item) => (
          <button
            key={item.title}
            type="button"
            onClick={() => onSelectPrompt(item.prompt)}
          >
            <span>{item.title}</span>
            <small>{item.subtitle}</small>
          </button>
        ))}
      </div>
    </div>
  )
}
