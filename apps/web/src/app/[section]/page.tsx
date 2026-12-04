import Terminal from "@/components/terminal";
import { Suspense } from "react";

export default function SectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="loading-shell">Opening research workspace…</div>
      }
    >
      <SectionContent params={params} />
    </Suspense>
  );
}

async function SectionContent({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  return <Terminal section={section} />;
}
