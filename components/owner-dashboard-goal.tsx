"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, ErrorSummary, FormActions } from "@gemsforge/ui";
import { StudioSelect, StudioTextField } from "@/components/studio-form";
import { OWNER_DASHBOARD_API } from "@/lib/owner-dashboard";
import { requestJson } from "@/lib/homepage-content";
import type { GoalFormOptions } from "@/lib/owner-dashboard-goals";

const GOALS_API = `${OWNER_DASHBOARD_API}/goals`;

type Phase = "closed" | "loading" | "form" | "saving" | "saved" | "error";
/** The form's fields, all as text while they are being edited. */
type Fields = { name: string; projectId: string; status: string; scope: string; nextStep: string; githubRepo: string; milestoneNumber: string };
const EMPTY: Fields = { name: "", projectId: "", status: "Next", scope: "", nextStep: "", githubRepo: "", milestoneNumber: "" };
/** Each field's input id, so the error summary's links can move focus to it. */
const fieldId = (field: string) => `dash-goal-${field}`;

/**
 * Add a goal (PORT-337): a button for the Goals panel and its dialog. The
 * form opens with the projects GemLife listed on the last refresh, and saves
 * through the owner-only goals route, which sends the goal to GemLife's
 * validated route. A failed save says so and keeps what was typed. `onSaved`
 * reloads the dashboard so the new goal shows.
 */
export function GoalButton({ onSaved }: { onSaved?: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("closed");
  const [options, setOptions] = useState<GoalFormOptions | null>(null);
  const [fields, setFields] = useState<Fields>(EMPTY);
  const [errors, setErrors] = useState<{ field: string; message: string }[]>([]);
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState<{ name: string; shown: boolean } | null>(null);

  // Move focus to the heading when the dialog opens or finishes, so a screen reader hears where it is.
  useEffect(() => { if (phase === "loading" || phase === "saved" || phase === "error") headingRef.current?.focus(); }, [phase]);
  // After a failed save, move focus to the list of problems.
  useEffect(() => { if (phase === "form" && (errors.length || problem)) summaryRef.current?.focus(); }, [phase, errors, problem]);

  const open = async () => {
    dialogRef.current?.showModal();
    setPhase("loading");
    setErrors([]);
    setProblem("");
    setSaved(null);
    const { data, error } = await requestJson<GoalFormOptions>(GOALS_API, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!data) { setProblem(error ?? "The goal form couldn’t be read."); setPhase("error"); return; }
    setOptions(data);
    setPhase(data.enabled && data.projects.length ? "form" : "error");
    if (!data.enabled) setProblem("GemLife is not connected yet, so goals can’t be saved from here.");
    else if (!data.projects.length) setProblem("No GemLife projects are saved yet. Refresh the dashboard, then try again: a goal has to belong to a project.");
  };

  const close = () => {
    // A save in flight finishes first: closing over it would leave the filled form to be sent twice.
    if (phase === "saving") return;
    const done = phase === "saved";
    dialogRef.current?.close();
    setPhase("closed");
    if (done) { setFields(EMPTY); onSaved?.(); }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setPhase("saving");
    setErrors([]);
    setProblem("");
    const { data, error, errors: fieldErrors } = await requestJson<{ saved: boolean; shown: boolean; goal: { name: string } }>(GOALS_API, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(fields),
    });
    if (!data) {
      const list = (fieldErrors ?? []) as { field: string; message: string }[];
      setErrors(list);
      setProblem(list.length ? "" : error ?? "The goal was not saved.");
      setPhase("form");
      return;
    }
    setSaved({ name: data.goal.name, shown: data.shown });
    setPhase("saved");
  };

  const set = (field: keyof Fields) => (value: string) => setFields((now) => ({ ...now, [field]: value }));
  const errorFor = (field: keyof Fields) => errors.find((item) => item.field === field)?.message;
  const busy = phase === "saving";

  return (
    <>
      <div className="dash-release-bar">
        <Button variant="outline" className="dash-goal-open" onPress={() => void open()}>Add a goal…</Button>
        <p className="dash-muted">Saves to GemLife.</p>
      </div>
      <dialog ref={dialogRef} className="home-history ws-history dash-release dash-goal" aria-labelledby="dash-goal-heading" onCancel={(event) => { if (phase === "saving") event.preventDefault(); }} onClose={() => { if (phase !== "closed") close(); }}>
        <div className="ws-history-head">
          <h2 id="dash-goal-heading" ref={headingRef} tabIndex={-1}>{phase === "saved" ? "Goal saved" : "Add a goal"}</h2>
          <Button variant="outline" tone="neutral" disabled={busy} onPress={close}>{phase === "saved" ? "Done" : "Close"}</Button>
        </div>

        {phase === "loading" ? <p className="dash-muted" role="status">Reading the GemLife projects…</p> : null}
        {phase === "error" ? <p className="dash-release-error" role="alert">{problem}</p> : null}

        {(phase === "form" || phase === "saving") && options ? (
          <form className="dash-goal-form" onSubmit={(event) => void save(event)} noValidate>
            <ErrorSummary ref={summaryRef} tabIndex={-1} errors={errors.map((item) => ({ id: fieldId(item.field), message: item.message }))} formError={problem ? `${problem} Your entries are still here, so you can try again.` : undefined} title="There’s a problem" titleLevel={3} />
            <StudioTextField id={fieldId("name")} label="Goal" value={fields.name} onChange={set("name")} error={errorFor("name")} maxLength={120} required autoComplete="off" />
            <StudioSelect id={fieldId("projectId")} label="Project" hint="Every goal belongs to one project." value={fields.projectId} onChange={set("projectId")} error={errorFor("projectId")} required>
              <option value="">Choose a project</option>
              {options.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </StudioSelect>
            <StudioSelect id={fieldId("status")} label="Status" value={fields.status} onChange={set("status")} error={errorFor("status")}>
              {options.statuses.map((status) => <option key={status} value={status}>{status}</option>)}
            </StudioSelect>
            <StudioTextField id={fieldId("scope")} label="Scope (optional)" hint="A short tag, such as Studio or Client." value={fields.scope} onChange={set("scope")} error={errorFor("scope")} maxLength={60} autoComplete="off" />
            <StudioTextField id={fieldId("nextStep")} label="Next step (optional)" value={fields.nextStep} onChange={set("nextStep")} error={errorFor("nextStep")} maxLength={300} autoComplete="off" />
            <StudioTextField id={fieldId("githubRepo")} label="GitHub repository (optional)" hint="As owner/name. With a milestone number, progress comes from that milestone’s issues." value={fields.githubRepo} onChange={set("githubRepo")} error={errorFor("githubRepo")} autoComplete="off" />
            <StudioTextField id={fieldId("milestoneNumber")} label="Milestone number (optional)" value={fields.milestoneNumber} onChange={set("milestoneNumber")} error={errorFor("milestoneNumber")} inputMode="numeric" autoComplete="off" />
            <FormActions>
              <Button variant="outline" tone="neutral" disabled={busy} onPress={close}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save goal"}</Button>
            </FormActions>
          </form>
        ) : null}

        {phase === "saved" && saved ? (
          <p className="dash-release-lead" role="status">
            <b>{saved.name}</b> is saved in GemLife. {saved.shown ? "It is in the Goals panel now if its status is In progress, and in the counts below it otherwise." : "It shows here after the next refresh."}
          </p>
        ) : null}
      </dialog>
    </>
  );
}
