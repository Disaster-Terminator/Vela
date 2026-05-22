import { Copy, FileText } from "lucide-react";
import { diffStats } from "../lib/utils.js";
import { Button } from "./ui/button.js";

export type DiffViewerProps = {
  unifiedDiff: string;
  files: string[];
};

export function DiffViewer({ unifiedDiff, files }: DiffViewerProps) {
  const stats = diffStats(unifiedDiff);

  return (
    <div className="diff-viewer" data-diff-viewer>
      <div className="diff-viewer-header">
        <div className="diff-viewer-title">
          <FileText aria-hidden="true" size={16} />
          <span>Diff</span>
          <span className="diff-stats">
            {files.length || stats.files} files <span className="diff-additions">+{stats.additions}</span>{" "}
            <span className="diff-deletions">-{stats.deletions}</span>
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            void navigator.clipboard?.writeText(unifiedDiff);
          }}
        >
          <Copy aria-hidden="true" size={14} />
          Copy
        </Button>
      </div>
      <div className="diff-file-list">
        {files.map((file) => (
          <div key={file} data-file-path={file}>
            {file}
          </div>
        ))}
      </div>
      <pre className="diff-pre">{unifiedDiff || "No diff is available yet."}</pre>
    </div>
  );
}
