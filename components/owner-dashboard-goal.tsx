"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, ErrorSummary, FormActions } from "@gemsforge/ui";
import { StudioSelect, StudioTextField } from "@/components/studio-form";
import { OWNER_DASHBOARD_API } from "@/lib/owner-dashboard";
import { requestJson } from "@/lib/homepage-content";
import type { GoalFormOptions } from "@/lib/owner-dashboard-goals";
import type { EditableGoal } from "@/lib/owner-dashboard-gemlife";

const GOALS_API = `${OWNER_DASHBOARD_API}/goals`;

type Phase = "closed" | "loading" | "form" | "saving" | "saved" | "error";
/** The form's fields, all as text while they are being edited. */
type Fields = { name: string; projectId: string; status: string; scope: string; nextStep: string; githubRepo: string; milestoneNumber: string };
const EMPTY: Fields = { name: "", projectId: "", status: "Next", scope: "", nextStep: "", githubRepo: "", milestoneNumber: "" };
/** A saved goal as form text. */
const fieldsOf = ({ name, projectId, status, scope, nextStep, githubRepo, milestoneNumber }: EditableGoal): Fields => ({ name, projectId, status, scope, nextStep, githubRepo, milestoneNumber: milestoneNumber === null ? "" : String(milestoneNumber) });
/** Each field's input id, so the error summary's links can move focus to it. */
const fieldId = (field: string) => `dash-goal-${field}`;

/**
 * Add a goal (PORT-337) and edit a goal (PORT-541): two buttons for the Goals
 * panel and the dialog they share. The form opens with the projects and goals
 * GemLife listed on the last refresh, and saves through the owner-only goals
 * route, which sends the goal to GemLife's validated routes. An edit starts by
 * choosing the goal, so goals that are not in the panel can be changed too, and
 * sends only the fields that differ from what the form opened with. A failed
 * save says so and keeps what was typed. `onSaved` reloads the dashboard so the
 * saved goal shows.
 */
export function GoalButtons({ onSaved }: { onSaved?: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("closed");
  const [options, setOptions] = useState<GoalFormOptions | null>(null);
  const [mode, setMode] = useState<"add" | "edit">("add");
  // The two forms keep their text apart, so an unfinished new goal is still there after an edit.
  const [added, setAdded] = useState<Fields>(EMPTY);
  const [edited, setEdited] = useState<Fields>(EMPTY);
  const [goalId, setGoalId] = useState("");
  const [errors, setErrors] = useState<{ field: string; message: string }[]>([]);
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState<{ name: string; shown: boolean } | null>(null);

  // Move focus to the heading when the dialog opens or finishes, so a screen reader hears where it is.
  useEffect(() => { if (phase === "loading" || phase === "saved" || phase === "error") headingRef.current?.focus(); }, [phase]);
  // After a failed save, move focus to the list of problems.
  useEffect(() => { if (phase === "form" && (errors.length || problem)) summaryRef.current?.focus(); }, [phase, errors, problem]);

  const editing = mode === "edit";
  const fields = editing ? edited : added;
  const goal = editing ? options?.goals.find((item) => item.id === goalId) : undefined;

  const open = async (next: "add" | "edit") => {
    setMode(next);
    setGoalId("");
    setEdited(EMPTY);
    dialogRef.current?.showModal();
    setPhase("loading");
    setErrors([]);
    setProblem("");
    setSaved(null);
    const { data, error } = await requestJson<GoalFormOptions>(GOALS_API, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!data) { setProblem(error ?? "The goal form couldn’t be read."); setPhase("error"); return; }
    setOptions(data);
    const listed = next === "edit" ? data.goals.length : data.projects.length;
    setPhase(data.enabled && listed ? "form" : "error");
    if (!data.enabled) setProblem("GemLife is not connected yet, so goals can’t be saved from here.");
    else if (!listed) setProblem(next === "edit" ? "No GemLife goals are saved yet. Refresh the dashboard, then try again." : "No GemLife projects are saved yet. Refresh the dashboard, then try again: a goal has to belong to a project.");
  };

  const close = () => {
    // A save in flight finishes first: closing over it would leave the filled form to be sent twice.
    if (phase === "saving") return;
    const done = phase === "saved";
    dialogRef.current?.close();
    setPhase("closed");
    if (done) { if (!editing) setAdded(EMPTY); onSaved?.(); }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setErrors([]);
    setProblem("");
    const before = goal ? fieldsOf(goal) : EMPTY;
    const changes = Object.fromEntries(Object.entries(edited).filter(([field, value]) => value !== before[field as keyof Fields]));
    if (editing && !goal) { setErrors([{ field: "goalId", message: "Choose the goal to change." }]); return; }
    if (editing && !Object.keys(changes).length) { setProblem("Nothing has changed yet."); return; }
    setPhase("saving");
    const { data, error, errors: fieldErrors } = await requestJson<{ saved: boolean; shown: boolean; goal: { name: string } }>(GOALS_API, {
      method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(editing ? { id: goalId, changes } : added),
    });
    if (!data) {
      const list = (fieldErrors ?? []) as { field: string; message: string }[];
      setErrors(list);
      setProblem(list.length ? "" : `${error ?? "The goal was not saved."} Your entries are still here, so you can try again.`);
      setPhase("form");
      return;
    }
    setSaved({ name: data.goal.name, shown: data.shown });
    setPhase("saved");
  };

  const set = (field: keyof Fields) => (value: string) => (editing ? setEdited : setAdded)((now) => ({ ...now, [field]: value }));
  /** Fills the form from the chosen goal; what was typed for another goal is dropped. */
  const choose = (id: string) => {
    const chosen = options?.goals.find((item) => item.id === id);
    setGoalId(chosen ? id : "");
    setEdited(chosen ? fieldsOf(chosen) : EMPTY);
    setErrors([]);
    setProblem("");
  };
  const errorFor = (field: keyof Fields | "goalId") => errors.find((item) => item.field === field)?.message;
  const busy = phase === "saving";
  const statuses = editing ? options?.editStatuses ?? [] : options?.statuses ?? [];
  const title = editing ? "Edit a goal" : "Add a goal";

  return (
    <>
      <div className="dash-release-bar">
        <Button variant="outline" className="dash-goal-open" onPress={() => void open("add")}>Add a goal…</Button>
        <Button variant="outline" className="dash-goal-open" onPress={() => void open("edit")}>Edit a goal…</Button>
        <p className="dash-muted">Saves to GemLife.</p>
      </div>
      <dialog ref={dialogRef} className="home-history ws-history dash-release dash-goal" aria-labelledby="dash-goal-heading" onCancel={(event) => { if (phase === "saving") event.preventDefault(); }} onClose={() => { if (phase !== "closed") close(); }}>
        <div className="ws-history-head">
          <h2 id="dash-goal-heading" ref={headingRef} tabIndex={-1}>{phase === "saved" ? "Goal saved" : title}</h2>
          <Button variant="outline" tone="neutral" disabled={busy} onPress={close}>{phase === "saved" ? "Done" : "Close"}</Button>
        </div>

        {phase === "loading" ? <p className="dash-muted" role="status">Reading the GemLife {editing ? "goals" : "projects"}…</p> : null}
        {phase === "error" ? <p className="dash-release-error" role="alert">{problem}</p> : null}

        {(phase === "form" || phase === "saving") && options ? (
          <form className="dash-goal-form" onSubmit={(event) => void save(event)} noValidate>
            <ErrorSummary ref={summaryRef} tabIndex={-1} errors={errors.map((item) => ({ id: fieldId(item.field), message: item.message }))} formError={problem || undefined} title="There’s a problem" titleLevel={3} />
            {editing ? (
              <StudioSelect id={fieldId("goalId")} label="Goal to edit" hint="Choosing another goal drops changes you haven’t saved." value={goalId} onChange={choose} error={errorFor("goalId")} disabled={busy} required>
                <option value="">Choose a goal</option>
                {options.goals.map((item) => <option key={item.id} value={item.id}>{item.name}{item.status ? ` (${item.status})` : ""}</option>)}
              </StudioSelect>
            ) : null}
            {!editing || goal ? <>
            <StudioTextField id={fieldId("name")} label={editing ? "Name" : "Goal"} value={fields.name} onChange={set("name")} error={errorFor("name")} maxLength={120} required autoComplete="off" />
            <StudioSelect id={fieldId("projectId")} label="Project" hint="Every goal belongs to one project." value={fields.projectId} onChange={set("projectId")} error={errorFor("projectId")} required>
              {/* An edited goal can sit in a project the last refresh did not list; it stays there unless changed. */}
              {goal?.projectId && !options.projects.some((project) => project.id === goal.projectId) ? <option value={goal.projectId}>Current project (not in the list)</option> : <option value="">Choose a project</option>}
              {options.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </StudioSelect>
            <StudioSelect id={fieldId("status")} label="Status" value={fields.status} onChange={set("status")} error={errorFor("status")}>
              {fields.status ? null : <option value="">Choose a status</option>}
              {statuses.map((status) => <option key={status} value={status}>{status}</option>)}
            </StudioSelect>
            <StudioTextField id={fieldId("scope")} label="Scope (optional)" hint="A short tag, such as Studio or Client." value={fields.scope} onChange={set("scope")} error={errorFor("scope")} maxLength={60} autoComplete="off" />
            <StudioTextField id={fieldId("nextStep")} label="Next step (optional)" value={fields.nextStep} onChange={set("nextStep")} error={errorFor("nextStep")} maxLength={300} autoComplete="off" />
            <StudioTextField id={fieldId("githubRepo")} label="GitHub repository (optional)" hint="As owner/name. With a milestone number, progress comes from that milestone’s issues." value={fields.githubRepo} onChange={set("githubRepo")} error={errorFor("githubRepo")} autoComplete="off" />
            <StudioTextField id={fieldId("milestoneNumber")} label="Milestone number (optional)" value={fields.milestoneNumber} onChange={set("milestoneNumber")} error={errorFor("milestoneNumber")} inputMode="numeric" autoComplete="off" />
            </> : null}
            <FormActions>
              <Button variant="outline" tone="neutral" disabled={busy} onPress={close}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Save goal"}</Button>
            </FormActions>
          </form>
        ) : null}

        {phase === "saved" && saved ? (
          <p className="dash-release-lead" role="status">
            <b>{saved.name}</b> is {editing ? "updated" : "saved"} in GemLife. {saved.shown ? editing ? "The Goals panel lists it while its status is In progress, and counts it when it is Next or Blocked." : "It is in the Goals panel now if its status is In progress, and in the counts below it otherwise." : "It shows here after the next refresh."}
          </p>
        ) : null}
      </dialog>
    </>
  );
}
