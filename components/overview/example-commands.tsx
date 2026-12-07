import Link from "next/link";
import { ArrowRightIcon } from "@/components/icons";

const examples = [
  "I have 10 tonnes of onions in Nashik. Where should I sell?",
  "Compare nearby onion markets for maximum net realization.",
  "What happens if transport becomes 20% more expensive?",
];

export function ExampleCommands() {
  return (
    <section aria-labelledby="example-commands-heading" className="mt-6">
      <h2 id="example-commands-heading" className="type-section text-ink">
        Try a decision
      </h2>
      <p className="mt-1 text-[13px] leading-[18px] text-muted">
        Open a request with a practical selling question, then edit it on Ask.
      </p>
      <ul className="mt-4 divide-y divide-border border-y border-border">
        {examples.map((example) => (
          <li key={example}>
            <Link
              href={`/ask?prompt=${encodeURIComponent(example)}`}
              className="group flex items-center justify-between gap-4 py-3 text-[13px] leading-[18px] text-ink-soft hover:text-ink"
            >
              <span>{example}</span>
              <ArrowRightIcon className="shrink-0 text-muted group-hover:text-action-strong" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
