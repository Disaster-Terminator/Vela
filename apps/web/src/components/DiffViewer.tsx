"use client";

import React, { useState, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { EditorView, basicSetup } from "codemirror";
import { unifiedMergeView, updateOriginalDoc } from "@codemirror/merge";
import { RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { githubDark } from "@uiw/codemirror-theme-github";
import { Copy, FileText, ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { Button } from "./ui/button.js";
import type { FileChange } from "../types.js";
import { parseDiffStats } from "../lib/utils.js";

interface DiffViewerProps {
    diff?: string; // Legacy git diff for fallback
    unifiedDiff?: string;
    files?: string[];
    fileChanges?: FileChange[];
    stats?: {
        additions: number;
        deletions: number;
        files: number;
    };
    className?: string;
}

// Get language extension based on file extension
const getLanguageExtension = (filename: string): Extension | null => {
    const ext = filename.split('.').pop()?.toLowerCase();
    switch (ext) {
        case 'js':
        case 'jsx':
        case 'ts':
        case 'tsx':
            return javascript({ jsx: true });
        case 'py':
            return python();
        default:
            return null;
    }
};

const diffLineHighlightPlugin = ViewPlugin.fromClass(
    class {
        decorations: DecorationSet;

        constructor(view: EditorView) {
            this.decorations = buildDiffLineDecorations(view);
        }

        update(update: ViewUpdate) {
            if (update.docChanged) {
                this.decorations = buildDiffLineDecorations(update.view);
            }
        }
    },
    {
        decorations: (plugin) => plugin.decorations
    }
);

function buildDiffLineDecorations(view: EditorView): DecorationSet {
    const builder = new RangeSetBuilder<Decoration>();
    for (let lineNumber = 1; lineNumber <= view.state.doc.lines; lineNumber += 1) {
        const line = view.state.doc.line(lineNumber);
        const text = line.text;
        if (text.startsWith("+") && !text.startsWith("+++")) {
            builder.add(line.from, line.from, Decoration.line({ class: "cm-diff-line-addition" }));
        } else if (text.startsWith("-") && !text.startsWith("---")) {
            builder.add(line.from, line.from, Decoration.line({ class: "cm-diff-line-deletion" }));
        } else if (text.startsWith("@@")) {
            builder.add(line.from, line.from, Decoration.line({ class: "cm-diff-line-hunk" }));
        } else if (text.startsWith("diff --git")) {
            builder.add(line.from, line.from, Decoration.line({ class: "cm-diff-line-file" }));
        }
    }
    return builder.finish();
}

const diffEditorTheme = EditorView.theme({
    '.cm-editor': {
        fontSize: '13px',
        fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
        backgroundColor: '#09090b',
        color: '#e4e4e7'
    },
    '.cm-scroller': {
        fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Monaco, Consolas, "Liberation Mono", "Courier New", monospace'
    },
    '.cm-gutters': {
        backgroundColor: '#111113',
        color: '#71717a',
        borderRightColor: '#27272a'
    },
    '.cm-diff-line-addition': {
        backgroundColor: 'rgba(34, 197, 94, 0.16)'
    },
    '.cm-diff-line-deletion': {
        backgroundColor: 'rgba(239, 68, 68, 0.16)'
    },
    '.cm-diff-line-hunk': {
        backgroundColor: 'rgba(59, 130, 246, 0.14)',
        color: '#93c5fd'
    },
    '.cm-diff-line-file': {
        backgroundColor: 'rgba(161, 161, 170, 0.12)',
        color: '#f4f4f5'
    },
    '.cm-merge-revert': {
        backgroundColor: 'rgba(239, 68, 68, 0.16)',
        borderLeft: '3px solid rgba(239, 68, 68, 0.7)'
    },
    '.cm-merge-accept': {
        backgroundColor: 'rgba(34, 197, 94, 0.16)',
        borderLeft: '3px solid rgba(34, 197, 94, 0.7)'
    }
});

// Unified merge view component for a single file
function FileMergeView({ fileChange }: { fileChange: FileChange }) {
    const [isExpanded, setIsExpanded] = useState(true);
    const [mergedContent, setMergedContent] = useState(fileChange.after);
    const containerRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);

    const handleCopyFile = () => {
        navigator.clipboard.writeText(mergedContent);
    };

    useEffect(() => {
        if (!containerRef.current || !isExpanded) return;

        // Clean up previous view if it exists
        if (viewRef.current) {
            viewRef.current.destroy();
            viewRef.current = null;
        }

        // Handle file creation/deletion cases
        const beforeContent = fileChange.before === 'FILE_NOT_EXISTS' ? '' : fileChange.before;
        const afterContent = fileChange.after === 'FILE_DELETED' ? '' : fileChange.after;

        const languageExtension = getLanguageExtension(fileChange.filename);

        const extensions = [
            basicSetup,
            unifiedMergeView({
                original: beforeContent,
                mergeControls: false, // Show accept/reject buttons
                highlightChanges: true,
                gutter: true
            }),
            githubDark,
            EditorView.editable.of(false), // Read-only for viewing
            diffEditorTheme
        ];

        // Add language extension if available
        if (languageExtension) {
            extensions.push(languageExtension);
        }

        // Add listener for content changes
        extensions.push(
            EditorView.updateListener.of(update => {
                // Listen for document changes
                if (update.docChanged) {
                    setMergedContent(update.state.doc.toString());
                    return;
                }

                // Listen for merge control actions (accept/revert)
                for (const tr of update.transactions) {
                    for (const effect of tr.effects) {
                        if (effect.is(updateOriginalDoc)) {
                            flushSync(() => {
                                setMergedContent(effect.value.doc.toString());
                            });
                            return;
                        }
                    }
                }
            })
        );

        viewRef.current = new EditorView({
            parent: containerRef.current,
            doc: afterContent,
            extensions,
        });

        return () => {
            if (viewRef.current) {
                viewRef.current.destroy();
                viewRef.current = null;
            }
        };
    }, [isExpanded, fileChange.filename, fileChange.before, fileChange.after]);

    if (!isExpanded) {
        return (
            <div className="diff-file-shell">
                <div className="px-6 py-4 pb-3">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 cursor-pointer" onClick={() => setIsExpanded(true)}>
                            <ChevronRight className="w-4 h-4" />
                            <span className="font-mono text-sm">{fileChange.filename}</span>
                            {fileChange.before === 'FILE_NOT_EXISTS' && (
                                <span className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded">NEW</span>
                            )}
                            {fileChange.after === 'FILE_DELETED' && (
                                <span className="text-xs bg-red-100 text-red-800 px-2 py-1 rounded">DELETED</span>
                            )}
                        </div>
                        <div className="flex items-center gap-1">
                            <Button variant="ghost" size="sm" onClick={handleCopyFile}>
                                <Copy className="w-3 h-3" />
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="diff-file-shell">
            <div className="diff-file-header">
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 cursor-pointer" onClick={() => setIsExpanded(false)}>
                        <ChevronDown className="w-4 h-4" />
                        <span className="font-mono text-sm">{fileChange.filename}</span>
                        {fileChange.before === 'FILE_NOT_EXISTS' && (
                            <span className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded">NEW</span>
                        )}
                        {fileChange.after === 'FILE_DELETED' && (
                            <span className="text-xs bg-red-100 text-red-800 px-2 py-1 rounded">DELETED</span>
                        )}
                    </div>
                    <div className="flex items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={handleCopyFile} title="Copy file content">
                            <Copy className="w-3 h-3" />
                        </Button>
                    </div>
                </div>
            </div>
            <div className="diff-file-body">
                <div className="overflow-hidden">
                    <div 
                        ref={containerRef}
                        className="min-h-[200px]"
                        style={{ width: '100%' }}
                    />
                </div>
            </div>
        </div>
    );
}

// Legacy diff viewer for when file changes aren't available
function LegacyDiffViewer({ diff, stats }: { diff: string; stats?: DiffViewerProps['stats'] }) {
    const containerRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);

    const handleCopy = () => {
        navigator.clipboard.writeText(diff);
    };

    useEffect(() => {
        if (!containerRef.current) return;

        // Clean up previous view if it exists
        if (viewRef.current) {
            viewRef.current.destroy();
            viewRef.current = null;
        }

        const extensions = [
            basicSetup,
            githubDark,
            diffEditorTheme,
            diffLineHighlightPlugin,
            EditorView.lineWrapping,
            EditorView.editable.of(false),
        ];

        viewRef.current = new EditorView({
            parent: containerRef.current,
            doc: diff,
            extensions
        });

        return () => {
            if (viewRef.current) {
                viewRef.current.destroy();
                viewRef.current = null;
            }
        };
    }, [diff]);

            return (
            <div className="diff-viewer-shell" data-diff-theme="dark" data-diff-line-highlighting="true">
                <div className="diff-viewer-toolbar">
                    <div className="flex items-center gap-4">
                        <span className="diff-viewer-title">Git Diff</span>
                        {stats && (
                            <div className="flex items-center gap-4 text-sm">
                                <div className="flex items-center gap-1">
                                    <FileText className="w-3 h-3" />
                                    <span>{stats.files} files</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="diff-additions">+{stats.additions}</span>
                                    <span className="diff-deletions">-{stats.deletions}</span>
                                </div>
                            </div>
                        )}
                    </div>
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleCopy}
                        className="diff-copy-button"
                    >
                        <Copy className="w-3 h-3" />
                    </Button>
                </div>
                
                <div className="diff-editor-frame">
                    <div 
                        ref={containerRef}
                        style={{ width: '100%', minHeight: '200px' }}
                    />
                </div>
            </div>
        );
}

export function DiffViewer({ diff, unifiedDiff, files = [], fileChanges, stats, className = "" }: DiffViewerProps) {
    const [expandAll, setExpandAll] = useState(false);
    const legacyDiff = diff ?? unifiedDiff ?? "";
    const displayStats = stats ?? parseDiffStats(legacyDiff);

    const handleCopyAll = () => {
        if (fileChanges && fileChanges.length > 0) {
            const allChanges = fileChanges.map(fc => 
                `--- ${fc.filename}\n+++ ${fc.filename}\n${fc.before}\n---\n${fc.after}`
            ).join('\n\n');
            navigator.clipboard.writeText(allChanges);
        } else if (legacyDiff) {
            navigator.clipboard.writeText(legacyDiff);
        }
    };

    const handleExpandAll = () => {
        setExpandAll(!expandAll);
        // Note: This would need to be implemented with a context or prop drilling
        // to actually control the expand/collapse state of individual files
    };

    // Use unified merge view if file changes are available, otherwise fall back to legacy diff
    if (fileChanges && fileChanges.length > 0) {
        return (
            <div className={className} data-diff-viewer="codemirror-merge" data-diff-theme="dark" data-diff-line-highlighting="true">
                {/* Header */}
                <div className="mb-4 flex items-center justify-between">
                    <div className="flex items-center gap-4">
                        <h3 className="text-lg font-semibold">File Changes</h3>
                        {displayStats && (
                            <div className="flex items-center gap-4 text-sm text-slate-600">
                                <div className="flex items-center gap-1">
                                    <FileText className="w-3 h-3" />
                                    <span>{displayStats.files} files</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="text-green-600 font-mono">+{displayStats.additions}</span>
                                    <span className="text-red-600 font-mono">-{displayStats.deletions}</span>
                                </div>
                            </div>
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                        <Button 
                            variant="outline" 
                            size="sm" 
                            onClick={handleExpandAll}
                        >
                            {expandAll ? 'Collapse All' : 'Expand All'}
                        </Button>
                        <Button variant="outline" size="sm" onClick={handleCopyAll}>
                            <Copy className="w-3 h-3 mr-1" />
                            Copy All
                        </Button>
                    </div>
                </div>

                {/* File Changes */}
                <div className="space-y-4">
                    {fileChanges.map((fileChange, index) => (
                        <FileMergeView 
                            key={`${fileChange.filename}-${index}`} 
                            fileChange={fileChange}
                        />
                    ))}
                </div>
            </div>
        );
    }

    // Fall back to legacy diff viewer
    if (legacyDiff) {
        return (
            <div className={className} data-diff-viewer="codemirror-legacy" data-diff-theme="dark" data-diff-line-highlighting="true" data-files={files.join(",")}>
                {files.length > 0 ? (
                    <div className="diff-file-list">
                        {files.map((file) => (
                            <button key={file} type="button" data-file-path={file}>
                                {file}
                            </button>
                        ))}
                    </div>
                ) : null}
                <LegacyDiffViewer diff={legacyDiff} stats={displayStats} />
            </div>
        );
    }

    // No diff data available
    return (
        <div className={`text-center py-8 text-slate-500 ${className}`}>
            <FileText className="w-12 h-12 mx-auto mb-4 opacity-50" />
            <p>No changes to display</p>
        </div>
    );
} 
