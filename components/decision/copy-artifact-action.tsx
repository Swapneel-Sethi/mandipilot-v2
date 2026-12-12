"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  copyDecisionArtifact,
  type DecisionArtifactClipboard,
} from "@/components/decision/artifact-copy";
import type { DecisionArtifact } from "../../lib/decision/artifact.ts";

type CopyDecisionArtifactButtonProps = {
  artifact: DecisionArtifact | null;
};

function browserClipboard(): DecisionArtifactClipboard | undefined {
  if (typeof navigator === "undefined") {
    return undefined;
  }
  return navigator.clipboard;
}

export function CopyDecisionArtifactButton({
  artifact,
}: CopyDecisionArtifactButtonProps) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const available = artifact !== null;

  async function copy() {
    const result = await copyDecisionArtifact(artifact, browserClipboard());
    setState(result.status === "copied" ? "copied" : "failed");
  }

  return (
    <span className="flex items-center gap-2">
      <Button
        variant="secondary"
        size="sm"
        onClick={copy}
        disabled={!available}
        aria-label="Copy decision artifact JSON"
      >
        Copy JSON
      </Button>
      <span role="status" aria-live="polite" className="text-[12px] leading-4">
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : ""}
      </span>
    </span>
  );
}
