import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { addDays, systemTimeZone, todayIn } from "../shared/usageModel";
import { t } from "../shared/i18n/index";

export function useMainDate() {
  const [today, setToday] = useState(() => todayIn(systemTimeZone()));
  const [selected, select] = useState("");
  useEffect(() => {
    const tick = () => setToday(todayIn(systemTimeZone()));
    const timer = window.setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, []);
  return { day: selected || today, today, select: (value: string) => select(value === today ? "" : value) };
}

export function MainDate({ day, today, select }: ReturnType<typeof useMainDate>) {
  return <div className="main-date">
    <button type="button" disabled={day <= "1970-01-02"} onClick={() => select(addDays(day, -1))} aria-label={t("main.previous")}><ChevronLeft size={15}/></button>
    <input type="date" min="1970-01-02" max={today} value={day} aria-label={t("main.date")}
      onChange={e => { if (e.target.value && e.target.validity.valid) select(e.target.value); }} />
    <button type="button" disabled={day >= today} onClick={() => select(addDays(day, 1))} aria-label={t("main.next")}><ChevronRight size={15}/></button>
  </div>;
}
