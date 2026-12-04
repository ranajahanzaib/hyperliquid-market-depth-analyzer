import Terminal from "@/components/terminal";
import { Suspense } from "react";

export default function Home() {
  return (
    <Suspense
      fallback={
        <div className="loading-shell">Opening research workspace…</div>
      }
    >
      <Terminal section="overview" />
    </Suspense>
  );
}
