import { TODO_TYPE_ID } from "@/hooks/useTodoSync";
import { trpc, trpcVanillaClient } from "@/lib/trpc/client";

export function useThreadTasks(threadId: string | undefined) {
  const todos = trpc.entities.list.useQuery({ typeId: TODO_TYPE_ID, limit: 2000 }, { enabled: !!threadId, staleTime: 60_000 });
  const utils = trpc.useUtils();
  const tasks = (todos.data?.items ?? []).filter((e) => threadId && e.fields["mailThreadId"] === threadId);
  const toggle = async (id: string, done: boolean) => {
    await trpcVanillaClient.entities.update.mutate({ id, fields: { done } });
    await utils.entities.list.invalidate({ typeId: TODO_TYPE_ID });
  };
  return { tasks, toggle };
}
