/** `*negritas*` como las pinta WhatsApp; lo demás, tal cual se mandó. */
export function WhatsAppText({ text }: { text: string }) {
  return text
    .split(/(\*[^*\n]+\*)/)
    .map((part, i) =>
      i % 2 === 1 ? (
        <strong key={i} className="font-semibold">
          {part.slice(1, -1)}
        </strong>
      ) : (
        part
      ),
    )
}
