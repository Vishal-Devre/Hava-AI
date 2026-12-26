import { useState } from 'react'
import { getInitials } from '../utils/format'
import './Avatar.css'

interface AvatarProps {
  name: string
  src?: string
  large?: boolean
}

export function Avatar({ name, src, large = false }: AvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  const showImage = Boolean(src) && failedSrc !== src
  const className = `avatar${large ? ' avatar--large' : ''}${showImage ? ' has-image' : ''}`

  return (
    <span className={className} aria-hidden="true">
      {showImage ? (
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(src || null)}
        />
      ) : (
        getInitials(name)
      )}
    </span>
  )
}
