import type { Metadata } from "next";
import { ValueView } from "@/components/views/value-view";

export const metadata: Metadata = { title: "Zawyżone kursy" };

export default function ValuePage() {
  return <ValueView />;
}
