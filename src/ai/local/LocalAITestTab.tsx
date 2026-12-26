// src/ai/local/LocalAITestTab.tsx
// Settings -> Local AI -> Test: compare downloaded models on this device using
// 20 fixed commands (15 English, 5 Kiswahili) and sequential "Try both" runs.
// Runs only against a temporary sandbox workspace; results stay on this device.

import { useEffect, useMemo, useRef, useState } from "react";
import { showToast } from "../../components/ui";
import {
  BENCHMARK_CASES,
  clearBenchmarkResults,
  deleteBenchmarkResult,
  formatBenchmarkReport,
  formatReplyDuration,
  loadBenchmarkResults,
  runModelBenchmark,
  runTryBoth,
  saveBenchmarkResult,
  type BenchmarkProgress,
  type BenchmarkRunResult,
  type TryBothResult,
} from "./modelBenchmark";
import type { LocalModelSpec } from "./models";

interface LocalAITestTabProps {
  models: ReadonlyArray<LocalModelSpec>;
  downloadedIds: ReadonlySet<string>;
  activeModelId: string | null;
}

export function LocalAITestTab({
  models,
  downloadedIds,
  activeModelId,
}: LocalAITestTabProps) {
  const downloadedModels = useMemo(
    () => models.filter((m) => downloadedIds.has(m.id)),
    [models, downloadedIds]
  );

  const defaultPrimaryId = useMemo(() => {
    if (activeModelId && downloadedIds.has(activeModelId)) return activeModelId;
    return downloadedModels[0]?.id ?? models[0]?.id ?? "";
  }, [activeModelId, downloadedIds, downloadedModels, models]);

  const defaultSecondaryId = useMemo(() => {
    const otherDownloaded = downloadedModels.find((m) => m.id !== defaultPrimaryId);
    if (otherDownloaded) return otherDownloaded.id;
    const otherAny = models.find((m) => m.id !== defaultPrimaryId);
    return otherAny?.id ?? defaultPrimaryId;
  }, [downloadedModels, models, defaultPrimaryId]);

  const [selectedModelId, setSelectedModelId] = useState(defaultPrimaryId);
  const [modelAId, setModelAId] = useState(defaultPrimaryId);
  const [modelBId, setModelBId] = useState(defaultSecondaryId);
  const [tryPrompt, setTryPrompt] = useState("Add a task to call mum tomorrow");

  const [results, setResults] = useState<BenchmarkRunResult[]>(() => loadBenchmarkResults());
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  const [runningBench, setRunningBench] = useState(false);
  const [benchProgress, setBenchProgress] = useState<BenchmarkProgress | null>(null);
  const [benchError, setBenchError] = useState<string | null>(null);
  const benchAbortRef = useRef<AbortController | null>(null);

  const [runningTryBoth, setRunningTryBoth] = useState(false);
  const [tryStage, setTryStage] = useState<"a" | "b" | null>(null);
  const [tryError, setTryError] = useState<string | null>(null);
  const [tryResult, setTryResult] = useState<TryBothResult | null>(null);
  const tryAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!models.some((m) => m.id === selectedModelId)) {
      setSelectedModelId(defaultPrimaryId);
    }
    if (!models.some((m) => m.id === modelAId)) {
      setModelAId(defaultPrimaryId);
    }
    if (!models.some((m) => m.id === modelBId)) {
      setModelBId(defaultSecondaryId);
    }
  }, [models, selectedModelId, modelAId, modelBId, defaultPrimaryId, defaultSecondaryId]);

  useEffect(() => {
    return () => {
      benchAbortRef.current?.abort();
      tryAbortRef.current?.abort();
    };
  }, []);

  const selectedModel = models.find((m) => m.id === selectedModelId) ?? null;
  const modelA = models.find((m) => m.id === modelAId) ?? null;
  const modelB = models.find((m) => m.id === modelBId) ?? null;
  const isSelectedDownloaded = Boolean(selectedModel && downloadedIds.has(selectedModel.id));
  const isAnyBusy = runningBench || runningTryBoth;

  const handleRunBenchmark = async () => {
    if (!selectedModel || isAnyBusy) return;
    setBenchError(null);
    setRunningBench(true);
    setBenchProgress({
      completed: 0,
      total: BENCHMARK_CASES.length,
      currentCase: BENCHMARK_CASES[0],
    });
    const controller = new AbortController();
    benchAbortRef.current = controller;

    try {
      const runResult = await runModelBenchmark(selectedModel, {
        signal: controller.signal,
        onProgress: (p) => setBenchProgress(p),
      });
      const updated = saveBenchmarkResult(runResult);
      setResults(updated);
      setExpandedRunId(runResult.id);
      showToast(
        `${selectedModel.label}: ${runResult.correctCount}/${runResult.totalCount} correct.`,
        "success"
      );
    } catch (err) {
      const isAbort =
        (err instanceof DOMException && err.name === "AbortError") ||
        (err instanceof Error && err.name === "AbortError");
      if (isAbort) {
        setBenchError("Stopped. Saved results were not changed.");
      } else {
        setBenchError(
          err instanceof Error
            ? err.message
            : "Could not complete the benchmark on this device."
        );
      }
    } finally {
      benchAbortRef.current = null;
      setRunningBench(false);
      setBenchProgress(null);
    }
  };

  const handleStopBenchmark = () => {
    benchAbortRef.current?.abort();
  };

  const handleTryBoth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modelA || !modelB || isAnyBusy) return;
    setTryError(null);
    setTryResult(null);
    setRunningTryBoth(true);
    setTryStage("a");
    const controller = new AbortController();
    tryAbortRef.current = controller;

    try {
      const out = await runTryBoth(modelA, modelB, tryPrompt, {
        signal: controller.signal,
        onStage: (stage) => setTryStage(stage),
      });
      setTryResult(out);
    } catch (err) {
      const isAbort =
        (err instanceof DOMException && err.name === "AbortError") ||
        (err instanceof Error && err.name === "AbortError");
      if (isAbort) {
        setTryError("Stopped.");
      } else {
        setTryError(
          err instanceof Error ? err.message : "Could not run both models on this device."
        );
      }
    } finally {
      tryAbortRef.current = null;
      setRunningTryBoth(false);
      setTryStage(null);
    }
  };

  const handleStopTryBoth = () => {
    tryAbortRef.current?.abort();
  };

  const handleCopyReport = async () => {
    const report = formatBenchmarkReport(results, tryResult);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(report);
        showToast("Results copied to clipboard.", "success");
      } else {
        showToast("Clipboard copy is not available in this browser.", "info");
      }
    } catch {
      showToast("Could not copy results to clipboard.", "error");
    }
  };

  const handleDeleteResult = (id: string) => {
    setResults(deleteBenchmarkResult(id));
    if (expandedRunId === id) setExpandedRunId(null);
  };

  const handleClearResults = () => {
    setResults(clearBenchmarkResults());
    setExpandedRunId(null);
    showToast("Saved benchmark results cleared.", "info");
  };

  const progressPct =
    benchProgress && benchProgress.total > 0
      ? Math.round((benchProgress.completed / benchProgress.total) * 100)
      : 0;

  return (
    <div className="local-ai-test-tab" data-testid="local-ai-test-tab">
      <div className="local-ai-intro">
        <p className="local-ai-muted">
          Runs <strong>20 fixed commands</strong> (15 English, 5 Kiswahili) inside a temporary test workspace — your real notes, tasks, and lists are never read or changed. Results stay on this device. Sharing is a manual copy only.
        </p>
      </div>

      <div className="local-ai-divider" />

      <div className="local-ai-models">
        <div className="local-ai-section-head">
          <h3>20-command test</h3>
          <span className="local-ai-muted">Device-only · Never writes real data</span>
        </div>

        <div className="local-ai-custom-row">
          <select
            className="local-ai-select"
            aria-label="Model to benchmark"
            value={selectedModelId}
            onChange={(e) => setSelectedModelId(e.target.value)}
            disabled={isAnyBusy}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} ({m.dtype}){downloadedIds.has(m.id) ? "" : " — not downloaded"}
              </option>
            ))}
          </select>

          {runningBench ? (
            <button
              type="button"
              className="btn-secondary local-ai-btn"
              onClick={handleStopBenchmark}
            >
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary local-ai-btn"
              onClick={() => void handleRunBenchmark()}
              disabled={!selectedModel || !isSelectedDownloaded || isAnyBusy}
            >
              Run 20 tests
            </button>
          )}
        </div>

        {!isSelectedDownloaded && selectedModel ? (
          <p className="local-ai-muted">
            Download <strong>{selectedModel.label}</strong> in the Models tab before running tests. Local mode never falls back to cloud providers.
          </p>
        ) : null}

        {runningBench && benchProgress ? (
          <div className="local-ai-progress-wrap" data-testid="local-ai-bench-progress">
            <div
              className="local-ai-meter"
              role="progressbar"
              aria-label="Benchmark progress"
              aria-valuemin={0}
              aria-valuemax={benchProgress.total}
              aria-valuenow={benchProgress.completed}
            >
              <div className="local-ai-meter-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <p className="local-ai-model-note">
              Running {Math.min(benchProgress.completed + 1, benchProgress.total)} of{" "}
              {benchProgress.total}: {benchProgress.currentCase.label}
            </p>
          </div>
        ) : null}

        {benchError ? (
          <p className="local-ai-error" role="alert">
            {benchError}
          </p>
        ) : null}

        {results.length > 0 ? (
          <div className="local-ai-actions">
            <button
              type="button"
              className="btn-secondary local-ai-btn"
              onClick={() => void handleCopyReport()}
            >
              Copy results
            </button>
            <button
              type="button"
              className="btn-secondary local-ai-btn is-danger"
              onClick={handleClearResults}
              disabled={isAnyBusy}
            >
              Clear saved results
            </button>
          </div>
        ) : null}

        {results.length > 0 ? (
          <div className="local-ai-model-list" data-testid="local-ai-bench-results">
            {results.map((r) => {
              const isExpanded = expandedRunId === r.id;
              return (
                <article key={r.id} className="local-ai-model-card">
                  <div className="local-ai-model-head">
                    <div className="local-ai-model-title-row">
                      <h4>{r.modelLabel}</h4>
                      <span className="local-ai-status-tag">{r.dtype}</span>
                    </div>
                    <span className="local-ai-status-tag">
                      {r.correctCount}/{r.totalCount} correct
                    </span>
                  </div>

                  <div className="local-ai-metrics-grid">
                    <div className="local-ai-metric">
                      <span className="local-ai-metric-label">Correct</span>
                      <strong>
                        {r.correctCount}/{r.totalCount} (Kiswahili {r.swahiliCorrectCount}/{r.swahiliTotalCount})
                      </strong>
                    </div>
                    <div className="local-ai-metric">
                      <span className="local-ai-metric-label">Avg reply time</span>
                      <strong>{formatReplyDuration(r.avgReplyMs)}</strong>
                    </div>
                    <div className="local-ai-metric">
                      <span className="local-ai-metric-label">Download size</span>
                      <strong>{r.sizeLabel}</strong>
                    </div>
                    <div className="local-ai-metric">
                      <span className="local-ai-metric-label">Failures</span>
                      <strong>
                        {r.failureCount}
                        {r.runtimeErrorCount > 0 ? ` (${r.runtimeErrorCount} errors)` : ""}
                      </strong>
                    </div>
                  </div>

                  <p className="local-ai-model-note">
                    {r.deviceHint} · Saved {new Date(r.ranAt).toLocaleString()}
                  </p>

                  <div className="local-ai-actions">
                    <button
                      type="button"
                      className="btn-secondary local-ai-btn"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedRunId(isExpanded ? null : r.id)}
                    >
                      {isExpanded ? "Hide details" : "Show 20 prompts"}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary local-ai-btn is-danger"
                      onClick={() => handleDeleteResult(r.id)}
                      disabled={isAnyBusy}
                    >
                      Delete result
                    </button>
                  </div>

                  {isExpanded ? (
                    <ul className="local-ai-case-list">
                      {r.cases.map((c) => (
                        <li key={c.caseId} className="local-ai-case-item">
                          <div className="local-ai-case-head">
                            <span>
                              <strong>{c.correct ? "Pass" : "Miss"}</strong> ·{" "}
                              {c.language === "sw" ? "Kiswahili" : "English"} · {c.prompt}
                            </span>
                            <span className="local-ai-muted">
                              {formatReplyDuration(c.elapsedMs)}
                            </span>
                          </div>
                          <p className="local-ai-model-note">
                            Got: {c.parsedSummary}
                            {c.reason ? ` — ${c.reason}` : ""}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : (
          <p className="local-ai-muted">No test results saved on this device yet.</p>
        )}
      </div>

      <div className="local-ai-divider" />

      <form className="local-ai-models" onSubmit={handleTryBoth} noValidate>
        <div className="local-ai-section-head">
          <h3>Try both</h3>
          <span className="local-ai-muted">Runs one after the other</span>
        </div>

        <p className="local-ai-muted">
          Send one prompt to two models sequentially (unloading Model A before loading Model B to keep memory safe) and compare results side by side.
        </p>

        <input
          type="text"
          className="local-ai-input"
          aria-label="Prompt to test on both models"
          value={tryPrompt}
          onChange={(e) => setTryPrompt(e.target.value)}
          placeholder="Type an English or Kiswahili command…"
          disabled={isAnyBusy}
        />

        <div className="local-ai-custom-row">
          <select
            className="local-ai-select"
            aria-label="First model"
            value={modelAId}
            onChange={(e) => setModelAId(e.target.value)}
            disabled={isAnyBusy}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                A: {m.label} ({m.dtype}){downloadedIds.has(m.id) ? "" : " — not downloaded"}
              </option>
            ))}
          </select>

          <select
            className="local-ai-select"
            aria-label="Second model"
            value={modelBId}
            onChange={(e) => setModelBId(e.target.value)}
            disabled={isAnyBusy}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                B: {m.label} ({m.dtype}){downloadedIds.has(m.id) ? "" : " — not downloaded"}
              </option>
            ))}
          </select>

          {runningTryBoth ? (
            <button
              type="button"
              className="btn-secondary local-ai-btn"
              onClick={handleStopTryBoth}
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              className="btn-primary local-ai-btn"
              disabled={!modelA || !modelB || !tryPrompt.trim() || isAnyBusy}
            >
              Try both
            </button>
          )}
        </div>

        {runningTryBoth ? (
          <p className="local-ai-model-note">
            Running {tryStage === "b" ? `Model B (${modelB?.label ?? ""})` : `Model A (${modelA?.label ?? ""})`}…
          </p>
        ) : null}

        {tryError ? (
          <p className="local-ai-error" role="alert">
            {tryError}
          </p>
        ) : null}

        {tryResult ? (
          <div className="local-ai-try-both-grid" data-testid="local-ai-try-both-results">
            {[tryResult.a, tryResult.b].map((side, idx) => (
              <article key={`${idx}-${side.modelId}`} className="local-ai-model-card">
                <div className="local-ai-model-head">
                  <h4>
                    {idx === 0 ? "Model A" : "Model B"}: {side.modelLabel}
                  </h4>
                  <span className="local-ai-status-tag">
                    {formatReplyDuration(side.elapsedMs)}
                  </span>
                </div>
                {side.error ? (
                  <p className="local-ai-error" role="alert">
                    {side.error}
                  </p>
                ) : (
                  <>
                    <p className="local-ai-model-meta">
                      <strong>Parsed:</strong> {side.parsedSummary}
                    </p>
                    {side.cleanText ? (
                      <p className="local-ai-model-note">{side.cleanText}</p>
                    ) : null}
                  </>
                )}
              </article>
            ))}
          </div>
        ) : null}
      </form>
    </div>
  );
}
