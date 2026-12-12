import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AnalysisView } from "@/components/views/analysis-view";
import { staticRunIds } from "@/server/static-pages";

export async function generateStaticParams() {
  return (await staticRunIds()).map((id) => ({ id: String(id) }));
}

export async function generateMetadata({ params }: PageProps<"/analysis/run/[id]">): Promise<Metadata> {
  return { title: `Analiza · przebieg ${(await params).id}` };
}

export default async function AnalysisRunPage({ params }: PageProps<"/analysis/run/[id]">) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  return <AnalysisView runId={id} />;
}
