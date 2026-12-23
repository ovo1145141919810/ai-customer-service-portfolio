import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

export type WorkspaceLocale = "en" | "zh" | "ms";
const WorkspaceLocaleContext = createContext<{
  locale: WorkspaceLocale; setLocale(locale: WorkspaceLocale): void;
} | null>(null);

export function WorkspaceLocaleProvider(props: { children: ReactNode }) {
  const [locale, setLocale] = useState<WorkspaceLocale>("en");
  const value = useMemo(() => ({ locale, setLocale }), [locale]);
  return <WorkspaceLocaleContext.Provider value={value}>{props.children}</WorkspaceLocaleContext.Provider>;
}

export function useWorkspaceLocale() {
  const value = useContext(WorkspaceLocaleContext);
  if (!value) throw new Error("workspace_locale_provider_required");
  return value;
}
