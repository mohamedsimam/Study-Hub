"use client";

import React, { useMemo, useState } from "react";
import { BookOpen, FileCheck2 } from "lucide-react";
import { ProgressBar } from "@/components/shared/UI";
import {
  calculateUnitsPaperProgress,
  PAST_PAPER_ROW_COUNT,
  TERM_PAPER_ROW_COUNT,
} from "@/lib/analytics/calculations";
import type { UnitPaperEntryRecord, UnitPaperType } from "@/types";

const unitSaveChains = new Map<string, Promise<void>>();

interface DraftRow {
  paperYear: string;
  mcqDone: boolean;
  mcqNumber: string;
  mcqNote: string;
  structureDone: boolean;
  essayDone: boolean;
  notes: string;
}

function toDraftRow(entry?: UnitPaperEntryRecord): DraftRow {
  return {
    paperYear: entry?.paperYear ?? "",
    mcqDone: Boolean(entry?.mcqDone),
    mcqNumber: entry?.mcqNumber ?? "",
    mcqNote: entry?.mcqNote ?? "",
    structureDone: Boolean(entry?.structureDone),
    essayDone: Boolean(entry?.essayDone),
    notes: entry?.notes ?? "",
  };
}

export function UnitPaperTables({
  unitId,
  unitName,
  entries,
  onEntriesSaved,
  onError,
}: {
  unitId: string;
  unitName: string;
  entries: UnitPaperEntryRecord[];
  onEntriesSaved: (saved: UnitPaperEntryRecord[]) => void;
  onError: (msg: string) => void;
}) {
  const [openSection, setOpenSection] = useState<UnitPaperType | null>(null);
  const [drafts, setDrafts] = useState<Record<string, DraftRow>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const unitEntries = useMemo(
    () => entries.filter((e) => e.unitId === unitId),
    [entries, unitId]
  );

  const entryMap = useMemo(() => {
    const m = new Map<string, UnitPaperEntryRecord>();
    for (const e of unitEntries) {
      m.set(`${e.paperType}:${e.rowIndex}`, e);
    }
    return m;
  }, [unitEntries]);

  const pastPct = calculateUnitsPaperProgress(
    [unitId],
    unitEntries,
    "past_paper"
  );
  const termPct = calculateUnitsPaperProgress(
    [unitId],
    unitEntries,
    "term_paper"
  );

  const getRow = (paperType: UnitPaperType, rowIndex: number): DraftRow => {
    const key = `${paperType}:${rowIndex}`;
    return drafts[key] ?? toDraftRow(entryMap.get(key));
  };

  const persistRow = (
    paperType: UnitPaperType,
    rowIndex: number,
    nextRow: DraftRow
  ) => {
    const key = `${paperType}:${rowIndex}`;
    setSavingKey(key);
    const prevChain = unitSaveChains.get(unitId) ?? Promise.resolve();
    const nextChain = prevChain.then(async () => {
      try {
        const res = await fetch("/api/unit-papers", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            unitId,
            paperType,
            rowIndex,
            ...nextRow,
          }),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error || "Failed to save unit paper entry.");
        }
        const json = (await res.json()) as {
          entries?: UnitPaperEntryRecord[];
        };
        if (json.entries && json.entries.length > 0) {
          onEntriesSaved(json.entries);
        }
      } catch (err) {
        onError(
          err instanceof Error ? err.message : "Failed to save unit paper."
        );
      } finally {
        setSavingKey((curr) => (curr === key ? null : curr));
      }
    });
    unitSaveChains.set(
      unitId,
      nextChain.catch(() => undefined)
    );
  };

  const updateDraft = (
    paperType: UnitPaperType,
    rowIndex: number,
    patch: Partial<DraftRow>,
    immediatePersist = false
  ) => {
    const key = `${paperType}:${rowIndex}`;
    const base = drafts[key] ?? toDraftRow(entryMap.get(key));
    const updated: DraftRow = { ...base, ...patch };
    setDrafts((prev) => ({ ...prev, [key]: updated }));
    if (immediatePersist) {
      persistRow(paperType, rowIndex, updated);
    }
  };

  const renderPaperTable = (paperType: UnitPaperType) => {
    const count =
      paperType === "past_paper" ? PAST_PAPER_ROW_COUNT : TERM_PAPER_ROW_COUNT;
    const rowIndices = Array.from({ length: count }, (_, i) => i + 1);
    const label =
      paperType === "past_paper"
        ? `Past Papers — 20 Years (${unitName})`
        : `Term Papers — 3 Years (${unitName})`;

    return (
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            {label}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            {savingKey?.startsWith(`${paperType}:`) ? (
              <span className="text-blue-500 font-medium">Saving...</span>
            ) : (
              <span>Auto-saved per row</span>
            )}
          </div>
        </div>

        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-[var(--bg-surface)] z-10">
              <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                <th className="py-2 pr-2 font-medium w-9">#</th>
                <th className="py-2 px-2 font-medium min-w-[100px]">
                  Paper Year
                </th>
                <th className="py-2 px-2 font-medium min-w-[125px]">
                  MCQ No.
                </th>
                <th className="py-2 px-2 font-medium min-w-[150px]">
                  MCQ Note
                </th>
                <th className="py-2 px-2 text-center font-medium w-20">
                  Structure
                </th>
                <th className="py-2 px-2 text-center font-medium w-16">
                  Essay
                </th>
                <th className="py-2 pl-2 font-medium min-w-[170px]">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {rowIndices.map((rowIndex) => {
                const row = getRow(paperType, rowIndex);
                const mcqChecked =
                  row.mcqDone || row.mcqNumber.trim().length > 0;
                return (
                  <tr
                    key={`${paperType}-${rowIndex}`}
                    className="hover:bg-[var(--bg-elevated)]/40"
                  >
                    <td className="py-1.5 pr-2 text-[var(--text-muted)] tabular-nums">
                      {rowIndex}
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        value={row.paperYear}
                        placeholder={`Year ${rowIndex}`}
                        aria-label={`${paperType} row ${rowIndex} year`}
                        onChange={(e) =>
                          updateDraft(paperType, rowIndex, {
                            paperYear: e.target.value,
                          })
                        }
                        onBlur={(e) =>
                          persistRow(paperType, rowIndex, {
                            ...getRow(paperType, rowIndex),
                            paperYear: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs outline-none focus:border-blue-500"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={mcqChecked}
                          aria-label={`${paperType} row ${rowIndex} mcq done`}
                          onChange={(e) =>
                            updateDraft(
                              paperType,
                              rowIndex,
                              { mcqDone: e.target.checked },
                              true
                            )
                          }
                          className="h-4 w-4 shrink-0 accent-emerald-500 cursor-pointer"
                        />
                        <input
                          type="text"
                          value={row.mcqNumber}
                          placeholder="No. / Marks"
                          aria-label={`${paperType} row ${rowIndex} mcq number`}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateDraft(paperType, rowIndex, {
                              mcqNumber: val,
                              mcqDone:
                                val.trim().length > 0 ? true : row.mcqDone,
                            });
                          }}
                          onBlur={(e) =>
                            persistRow(paperType, rowIndex, {
                              ...getRow(paperType, rowIndex),
                              mcqNumber: e.target.value,
                            })
                          }
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs tabular-nums outline-none focus:border-blue-500"
                        />
                      </div>
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        value={row.mcqNote}
                        placeholder="MCQ note..."
                        aria-label={`${paperType} row ${rowIndex} mcq note`}
                        onChange={(e) =>
                          updateDraft(paperType, rowIndex, {
                            mcqNote: e.target.value,
                          })
                        }
                        onBlur={(e) =>
                          persistRow(paperType, rowIndex, {
                            ...getRow(paperType, rowIndex),
                            mcqNote: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs outline-none focus:border-blue-500"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-center">
                      <input
                        type="checkbox"
                        checked={row.structureDone}
                        aria-label={`${paperType} row ${rowIndex} structure`}
                        onChange={(e) =>
                          updateDraft(
                            paperType,
                            rowIndex,
                            { structureDone: e.target.checked },
                            true
                          )
                        }
                        className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-center">
                      <input
                        type="checkbox"
                        checked={row.essayDone}
                        aria-label={`${paperType} row ${rowIndex} essay`}
                        onChange={(e) =>
                          updateDraft(
                            paperType,
                            rowIndex,
                            { essayDone: e.target.checked },
                            true
                          )
                        }
                        className="h-4 w-4 accent-emerald-500 cursor-pointer"
                      />
                    </td>
                    <td className="py-1.5 pl-2">
                      <input
                        type="text"
                        value={row.notes}
                        placeholder="Notes..."
                        aria-label={`${paperType} row ${rowIndex} notes`}
                        onChange={(e) =>
                          updateDraft(paperType, rowIndex, {
                            notes: e.target.value,
                          })
                        }
                        onBlur={(e) =>
                          persistRow(paperType, rowIndex, {
                            ...getRow(paperType, rowIndex),
                            notes: e.target.value,
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs outline-none focus:border-blue-500"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="pt-2 border-t border-[var(--border-subtle)] space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() =>
            setOpenSection((prev) =>
              prev === "past_paper" ? null : "past_paper"
            )
          }
          className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
            openSection === "past_paper"
              ? "border-violet-500/60 bg-violet-500/10"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <FileCheck2 className="h-4 w-4 shrink-0 text-violet-500" />
            <div>
              <div className="font-semibold text-[var(--text-primary)]">
                Past Papers (20 Years)
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                {openSection === "past_paper"
                  ? "Click to hide table"
                  : "Click to open 20-year paper log"}
              </div>
            </div>
          </div>
          <div className="w-24 shrink-0">
            <ProgressBar
              value={pastPct}
              colorHex="#8b5cf6"
              heightClass="h-1.5"
              showLabel
            />
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setOpenSection((prev) =>
              prev === "term_paper" ? null : "term_paper"
            )
          }
          className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
            openSection === "term_paper"
              ? "border-emerald-500/60 bg-emerald-500/10"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="h-4 w-4 shrink-0 text-emerald-500" />
            <div>
              <div className="font-semibold text-[var(--text-primary)]">
                Term Papers (3 Years)
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                {openSection === "term_paper"
                  ? "Click to hide table"
                  : "Click to open 3-year term paper log"}
              </div>
            </div>
          </div>
          <div className="w-24 shrink-0">
            <ProgressBar
              value={termPct}
              colorHex="#10b981"
              heightClass="h-1.5"
              showLabel
            />
          </div>
        </button>
      </div>

      {openSection === "past_paper" && renderPaperTable("past_paper")}
      {openSection === "term_paper" && renderPaperTable("term_paper")}
    </div>
  );
}
