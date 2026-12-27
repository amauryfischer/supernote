import { Skeleton } from "@supernote/ui";
import { errorText } from "./bits";

export function Loading() {
  return (
    <div className="flex flex-col gap-2 p-2" aria-busy="true" aria-label="Chargement">
      {[1, 2, 3, 4, 5].map((n) => (
        <Skeleton key={n} className="h-9 w-full" />
      ))}
    </div>
  );
}

export const Nothing = ({ children }: { children: string }) => (
  <p className="px-3 py-6 text-center text-[13px]" style={{ color: "var(--text-muted)" }}>{children}</p>
);

export const Failure = ({ error }: { error: unknown }) => (
  <p role="alert" className="px-3 py-6 text-center text-[13px]" style={{ color: "var(--color-danger)" }}>{errorText(error)}</p>
);
