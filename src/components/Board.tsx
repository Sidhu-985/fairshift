"use client";
import { motion, MotionConfig } from "motion/react";
import type { EventView } from "@/lib/event";
import { brokenReason, canWork, slotTime } from "@/lib/schedule";
import type { Assignment, Plan } from "@/lib/types";

const CATEGORY = { health: "Health", farming: "Farming", campus: "Campus life", energy: "Energy" } as const;

/** The judging rack: a row per judge, a pocket per slot, a card per review. */
export function Board({ event, plan, still }: { event: EventView; plan?: Plan | null; still?: boolean }) {
  const assignments = plan ? plan.assignments : event.assignments;
  const slotCount = plan ? plan.slotCount : event.slotCount;
  const slots = Array.from({ length: slotCount }, (_, i) => i + 1);
  const moved = new Set(plan?.changes.map((c) => c.assignmentId));
  const loose = plan ? [] : assignments.filter((a) => brokenReason(event, a));
  const looseIds = new Set(loose.map((a) => a.id));
  const placed = new Map(assignments.filter((a) => !looseIds.has(a.id)).map((a) => [`${a.judgeId}/${a.slot}`, a]));
  const rows = event.judges.filter((j) => j.status === "active");
  const reserves = event.judges.filter((j) => j.status !== "active");

  const card = (a: Assignment, where: string) => {
    const t = event.teams.find((x) => x.id === a.teamId)!;
    const label = `Team ${t.number}, ${t.name}, ${CATEGORY[t.category]}. ${a.status === "done" ? "Reviewed" : where}${moved.has(a.id) ? ". Moved in this plan" : ""}`;
    return (
      <motion.div
        layoutId={still ? undefined : a.id}
        transition={{ type: "spring", stiffness: 260, damping: 30 }}
        className="tcard"
        data-category={t.category}
        data-done={a.status === "done" || undefined}
        data-moved={moved.has(a.id) || undefined}
        title={label}
      >
        <span aria-hidden>{t.number}</span>
        <span className="sr">{label}</span>
      </motion.div>
    );
  };

  return (
    <MotionConfig reducedMotion="user">
      <section className="rack" aria-label={plan ? "Proposed schedule" : "Current schedule"}>
        <div className="rack-scroll" tabIndex={0} role="group" aria-label="Schedule table">
          <table>
            <thead>
              <tr>
                <th scope="col">Judge</th>
                {slots.map((s) => (
                  <th key={s} scope="col" data-now={s === event.currentSlot || undefined} data-extra={s > event.slotCount || undefined}>
                    {slotTime(event, s)}
                    {s === event.currentSlot && <small>now</small>}
                    {s > event.slotCount && <small>extra</small>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((j) => {
                const gone = j.leavesAtSlot !== null;
                return (
                  <tr key={j.id} data-gone={gone || undefined}>
                    <th scope="row">
                      {j.name}
                      <small>{gone ? `Left, ${slotTime(event, j.leavesAtSlot!)}` : j.fromSlot > 1 ? `Reserve, from ${slotTime(event, j.fromSlot)}` : j.role}</small>
                    </th>
                    {slots.map((s) => {
                      const a = placed.get(`${j.id}/${s}`);
                      return (
                        <td key={s} data-shut={(s >= event.currentSlot && !canWork(j, s)) || undefined}>
                          <div className="pocket">{a && card(a, `With ${j.name} at ${slotTime(event, s)}`)}</div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="tray" data-full={loose.length > 0 || undefined}>
          <p>{loose.length ? `${loose.length} reviews have no judge` : plan ? "Every review has a judge in this plan" : "Every review has a judge"}</p>
          <div className="tray-cards">{loose.map((a) => <div className="pocket" key={a.id}>{card(a, "Needs a judge")}</div>)}</div>
        </div>
        <footer className="legend">
          <ul>
            {Object.entries(CATEGORY).map(([k, v]) => <li key={k}><i data-category={k} />{v}</li>)}
          </ul>
          {reserves.length > 0 && (
            <p>
              On call: {reserves.map((j) => `${j.name}${j.status === "declined" ? " (declined)" : event.requests.some((r) => r.judgeId === j.id && r.status === "pending") ? " (asked)" : ""}`).join(", ")}
            </p>
          )}
        </footer>
      </section>
    </MotionConfig>
  );
}
