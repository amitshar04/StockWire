export default function SentimentBadge({ sentiment }) {
  return <span className={`pill ${sentiment}`}>{sentiment}</span>;
}
