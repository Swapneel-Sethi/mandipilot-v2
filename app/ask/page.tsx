import type { Metadata } from "next";
import { GuidedForm } from "@/components/ask/guided-form";
import { PageHeader } from "@/components/shell/page-header";

export const metadata: Metadata = { title: "Compare markets" };

export default function AskPage() {
  return <>
    <PageHeader title="Compare markets" subtitle="Choose your commodity, quantity and origin to compare estimated seller returns." support="Prices come from the active verified market snapshot, not live quotes. Coverage is limited to mapped Maharashtra locations." />
    <GuidedForm />
  </>;
}
