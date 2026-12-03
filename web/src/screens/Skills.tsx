import { useState } from "react";
import { BookOpen } from "lucide-react";
import type { SkillView } from "../../../src/board/types.ts";
import { api } from "../api";
import { Badge, Callout, PageHeader } from "../components/bits";
import { Page } from "../components/Shell";
import { param, useLoad } from "../lib";
import { Dialog, DialogContent } from "../ui/Dialog";
import { Text } from "../ui/Text";
import { Empty } from "./Memory";

/** The agent's skills: a card grid; a card opens its SKILL.md, read-only. */
export function SkillsScreen() {
  const { data } = useLoad(() => api.skills());
  const skills = data?.skills ?? [];
  const [open, setOpen] = useState<string | null>(param("skill"));
  const current = skills.find((s) => s.name === open);

  return (
    <Page>
      <PageHeader title="스킬" description="에이전트가 특정 종류의 일을 할 때 꺼내 읽는 절차예요." />
      <div className="mb-6">
        <Callout icon={<BookOpen aria-hidden />}>
          <Text color="secondary">스킬은 skills/ 폴더의 SKILL.md 예요. 에이전트가 필요할 때 읽어요.</Text>
        </Callout>
      </div>
      {data && skills.length === 0 && <Empty text="스킬이 없어요." />}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {skills.map((s) => (
          <SkillCard key={s.name} skill={s} onOpen={() => setOpen(s.name)} />
        ))}
      </div>
      <Dialog open={Boolean(current)} onOpenChange={(o) => !o && setOpen(null)}>
        {current && (
          <DialogContent title={<span className="font-mono">{current.name}</span>} description={current.description} size="large">
            <pre className="m-0 rounded-2xl bg-foreground-3 p-4 sm:max-h-[52vh] sm:overflow-auto sm:p-5 font-sans text-sm leading-relaxed whitespace-pre-wrap text-foreground-primary">
              {current.body}
            </pre>
          </DialogContent>
        )}
      </Dialog>
    </Page>
  );
}

function SkillCard({ skill, onOpen }: { skill: SkillView; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex cursor-pointer flex-col gap-2 rounded-2xl border border-foreground-10 bg-background-primary p-4 sm:min-h-[132px] sm:p-5 text-left font-sans transition-colors hover:border-foreground-20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground-primary"
    >
      <span className="flex items-center justify-between gap-2">
        <code className="truncate font-mono text-[13px] font-medium text-foreground-primary">{skill.name}</code>
        <Badge className="h-5 shrink-0 px-2">{skill.source === "repo" ? "기본" : "이 설치"}</Badge>
      </span>
      <Text color="secondary" lineClamp={3} className="text-pretty">
        {skill.description}
      </Text>
    </button>
  );
}
