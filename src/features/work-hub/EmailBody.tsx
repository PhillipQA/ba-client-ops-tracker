import { splitQuoted } from '../email/quotedText'

/** An email's own text, with the earlier messages it quotes folded under "Show quoted text". */
export default function EmailBody({ body }: { body?: string | null }) {
  if (!body) return <p>No plain text body available.</p>
  const { main, quoted } = splitQuoted(body)
  return (
    <>
      <p>{main}</p>
      {quoted && (
        <details className="communication-quoted">
          <summary>Show quoted text</summary>
          <p>{quoted}</p>
        </details>
      )}
    </>
  )
}
