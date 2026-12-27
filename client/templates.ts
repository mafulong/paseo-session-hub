import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { hubTemplateRemoveRpc, hubTemplateSaveRpc, hubTemplatesListRpc, type HubTemplate } from "../shared/contracts";

export function useTemplatesQuery() {
  const list = useRpc(hubTemplatesListRpc);
  return useQuery({ queryKey: ["session-hub", "templates"], queryFn: () => list({}), staleTime: 4000 });
}

export function useTemplateActions() {
  const queryClient = useQueryClient();
  const saveTemplate = useRpc(hubTemplateSaveRpc);
  const removeTemplate = useRpc(hubTemplateRemoveRpc);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["session-hub", "templates"] });
  return {
    async save(input: { id?: string | null; title: string; text: string }): Promise<HubTemplate> {
      const result = await saveTemplate({ id: input.id ?? null, title: input.title, text: input.text });
      void invalidate();
      return result.template;
    },
    async remove(id: string): Promise<void> {
      await removeTemplate({ id });
      void invalidate();
    },
  };
}
