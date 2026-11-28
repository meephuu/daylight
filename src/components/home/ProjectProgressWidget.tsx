import { Card } from "@/components/ui/card";
import type { Project } from "@/lib/db/projects";

export function ProjectProgressWidget({ projects }: { projects: Project[] }) {
  const active = projects.filter((project) => !project.archived);

  return (
    <section aria-label="Projects" className="flex flex-col gap-3">
      {/* Title on the sky, level with Countdown's beside it (32px row). */}
      <div className="flex h-8 items-center px-1">
        <h2 className="font-display text-[19px] font-semibold tracking-[-0.02em]">Projects</h2>
      </div>

      {/*
        Beside Countdown (lg and up) the pane fills the height the tiles set and scrolls inside past what fits,
        so adding projects never stretches the countdown tiles.
      */}
      <div className="flex flex-1 flex-col lg:relative">
        <Card className="@container flex-1 gap-0 py-0 lg:absolute lg:inset-0">
          {/* Both edges fade, so rows scrolling past melt away instead of being cut in half. */}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-6 [mask-image:linear-gradient(to_bottom,transparent,black_10px,black_calc(100%-10px),transparent)]">
            {active.length === 0 ? (
              <p className="text-center text-sm text-muted-foreground">No projects yet. Create one on the Tasks page.</p>
            ) : (
              <ul className="grid gap-x-8 gap-y-4 @[26rem]:grid-cols-2 @[52rem]:grid-cols-3">
                {active.map((project) => {
                  const percent =
                    project.totalTasks === 0 ? 0 : Math.round((project.doneTasks / project.totalTasks) * 100);
                  return (
                    <li key={project.id}>
                      <div className="flex items-center gap-2 text-sm">
                        <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
                        <span className="min-w-0 flex-1 truncate font-medium">{project.name}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {project.doneTasks}/{project.totalTasks} · {percent}%
                        </span>
                      </div>
                      {/* Each project keeps its own colour everywhere it appears. */}
                      <div
                        role="progressbar"
                        aria-label={`${project.name} progress`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percent}
                        className="mt-2 h-1.5 overflow-hidden rounded-full"
                        style={{ backgroundColor: `color-mix(in srgb, ${project.color} 18%, transparent)` }}
                      >
                        <div
                          className="h-full rounded-full transition-[width] duration-500"
                          style={{ width: `${percent}%`, backgroundColor: project.color }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Card>
      </div>
    </section>
  );
}
