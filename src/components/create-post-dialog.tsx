"use client";

import * as React from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useMutation, useQueryClient, useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import {
  MessageSquare,
  Loader2,
  Sparkles,
  Tag as TagIcon,
  Image as ImageIcon,
  Building2,
  Calendar as CalendarIcon,
  X,
  Crop,
} from "lucide-react";
import { toast } from "sonner";

import { apiPost, apiGet } from "@/lib/api-client";
import { ImageCropModal } from "@/components/ui/image-crop-modal";
import { CroppedImage } from "@/components/ui/cropped-image";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { ManagedCommunity } from "@/app/(dashboard)/page";

interface EventSummaryOption {
  id: string;
  title: string;
  startsAt?: string;
  starts_at?: string;
  approvalStatus?: string;
  approval_status?: string;
}

const postFormSchema = z
  .object({
    targetType: z.enum(["community", "event"]),
    communitySlug: z.string().min(1, "Please select a community"),
    eventId: z.string().optional().or(z.literal("")),
    title: z
      .string()
      .max(150, "Title cannot exceed 150 characters")
      .optional()
      .or(z.literal("")),
    content: z
      .string()
      .max(10000, "Content cannot exceed 10,000 characters")
      .optional()
      .or(z.literal("")),
    mediaUrl: z
      .string()
      .refine(
        (val) => !val || val === "" || /^(https?:\/\/|data:image\/|blob:|\/).+/i.test(val),
        {
          message: "Please enter a valid URL or image URI",
        }
      )
      .optional()
      .or(z.literal("")),
    tags: z
      .string()
      .optional()
      .or(z.literal("")),
  })
  .refine(
    (data) => data.targetType === "community" || Boolean(data.eventId && data.eventId.trim()),
    {
      message: "Please select an event to post in",
      path: ["eventId"],
    }
  )
  .refine(
    (data) =>
      Boolean(
        (data.title && data.title.trim().length > 0) ||
        (data.content && data.content.trim().length > 0) ||
        (data.mediaUrl && data.mediaUrl.trim().length > 0)
      ),
    {
      message: "Please provide at least a title, some text content, or a media image URL.",
      path: ["content"],
    }
  );

export type PostFormValues = z.infer<typeof postFormSchema>;

interface CreatePostDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  communities?: ManagedCommunity[];
  defaultSlug?: string;
  defaultEventId?: string;
  lockCommunity?: boolean;
  onSuccess?: (slug: string, eventId?: string) => void;
}

export function CreatePostDialog({
  open,
  onOpenChange,
  communities: propCommunities,
  defaultSlug,
  defaultEventId,
  lockCommunity = false,
  onSuccess,
}: CreatePostDialogProps) {
  const queryClient = useQueryClient();

  const { data: fetchedCommunities } = useQuery<ManagedCommunity[]>({
    queryKey: ["managedCommunities"],
    queryFn: () => apiGet<ManagedCommunity[]>("/users/me/communities"),
    enabled: open && (!propCommunities || propCommunities.length === 0),
  });

  const communities = React.useMemo(
    () =>
      propCommunities && propCommunities.length > 0
        ? propCommunities
        : fetchedCommunities || [],
    [propCommunities, fetchedCommunities]
  );

  const [cropModalOpen, setCropModalOpen] = React.useState(false);
  const form = useForm<PostFormValues>({
    resolver: zodResolver(postFormSchema),
    defaultValues: {
      targetType: defaultEventId ? "event" : "community",
      communitySlug: defaultSlug || (communities[0]?.slug ?? ""),
      eventId: defaultEventId || "",
      title: "",
      content: "",
      mediaUrl: "",
      tags: "",
    },
  });

  // Reset form when dialog opens or defaults change
  React.useEffect(() => {
    if (open) {
      form.reset({
        targetType: defaultEventId ? "event" : "community",
        communitySlug: defaultSlug || (communities[0]?.slug ?? ""),
        eventId: defaultEventId || "",
        title: "",
        content: "",
        mediaUrl: "",
        tags: "",
      });
    }
  }, [open, defaultSlug, defaultEventId, communities, form]);

  const mediaUrlValue = form.watch("mediaUrl");
  const selectedSlug = form.watch("communitySlug");
  const targetType = form.watch("targetType");

  // Fetch events for the selected community when posting to an event
  const { data: communityEventsRaw, isLoading: isLoadingEvents } = useQuery<
    EventSummaryOption[] | { data: EventSummaryOption[] }
  >({
    queryKey: ["communityEventsForPost", selectedSlug],
    queryFn: () =>
      apiGet<EventSummaryOption[] | { data: EventSummaryOption[] }>(
        `/communities/${selectedSlug}/events?limit=100`
      ),
    enabled: open && Boolean(selectedSlug) && targetType === "event",
  });

  const communityEvents: EventSummaryOption[] = React.useMemo(() => {
    if (!communityEventsRaw) return [];
    const list = Array.isArray(communityEventsRaw)
      ? communityEventsRaw
      : communityEventsRaw.data || [];
    return list.filter(
      (ev) => (ev.approvalStatus || ev.approval_status || "approved") !== "rejected"
    );
  }, [communityEventsRaw]);

  // Auto-select defaultEventId or first event if none picked yet
  React.useEffect(() => {
    if (targetType === "event" && communityEvents.length > 0) {
      const current = form.getValues("eventId");
      if (!current || !communityEvents.some((e) => e.id === current)) {
        const match = defaultEventId && communityEvents.find((e) => e.id === defaultEventId);
        form.setValue("eventId", match ? match.id : communityEvents[0].id);
      }
    }
  }, [targetType, communityEvents, defaultEventId, form]);

  const createPostMutation = useMutation({
    mutationFn: (values: PostFormValues) => {
      const rawTags = values.tags
        ? values.tags
            .split(",")
            .map((t) => t.trim().toLowerCase())
            .filter((t) => t.length > 0)
        : [];
      const cleanTags = Array.from(new Set(rawTags)).slice(0, 10);

      const payload = {
        title: values.title?.trim() || undefined,
        content: values.content?.trim() || undefined,
        mediaUrl: values.mediaUrl?.trim() || undefined,
        tags: cleanTags.length > 0 ? cleanTags : undefined,
      };

      if (values.targetType === "event" && values.eventId) {
        return apiPost(`/events/${values.eventId}/posts`, payload);
      }
      return apiPost(`/communities/${values.communitySlug}/posts`, payload);
    },
    onSuccess: (_, variables) => {
      toast.success(
        variables.targetType === "event"
          ? "Event post published successfully!"
          : "Community post published successfully!"
      );
      if (variables.communitySlug) {
        queryClient.invalidateQueries({ queryKey: ["communityPosts", variables.communitySlug] });
        queryClient.invalidateQueries({ queryKey: ["adminCommunityStats", variables.communitySlug] });
        queryClient.invalidateQueries({ queryKey: ["community", variables.communitySlug] });
      }
      if (variables.targetType === "event" && variables.eventId) {
        queryClient.invalidateQueries({ queryKey: ["eventPosts", variables.eventId] });
      }
      onOpenChange(false);
      form.reset();
      if (onSuccess && variables.communitySlug) {
        onSuccess(
          variables.communitySlug,
          variables.targetType === "event" ? variables.eventId || undefined : undefined
        );
      }
    },
    onError: (err) => {
      if (isAxiosError(err)) {
        const errorData = err.response?.data?.error;
        toast.error(errorData?.message || "Failed to publish post.");
      } else {
        toast.error("An unexpected error occurred while publishing your post.");
      }
    },
  });

  const onSubmit = (values: PostFormValues) => {
    createPostMutation.mutate(values);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl flex items-center gap-2">
              <MessageSquare className="h-5 w-5 text-blue-500" />
              <span>Create Post</span>
            </DialogTitle>
            <DialogDescription>
              Publish a post to a community feed or inside one of its scheduled events.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-4 py-2">
            {/* Post Destination Toggle: Community vs Event */}
            <div className="space-y-1.5">
              <Label>Post Destination</Label>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={targetType === "community" ? "default" : "outline"}
                  size="sm"
                  onClick={() => {
                    form.setValue("targetType", "community");
                    form.setValue("eventId", "");
                  }}
                  className="gap-1.5 cursor-pointer"
                >
                  <Building2 className="h-4 w-4" />
                  <span>Community</span>
                </Button>
                <Button
                  type="button"
                  variant={targetType === "event" ? "default" : "outline"}
                  size="sm"
                  onClick={() => form.setValue("targetType", "event")}
                  className="gap-1.5 cursor-pointer"
                >
                  <CalendarIcon className="h-4 w-4" />
                  <span>Event</span>
                </Button>
              </div>
            </div>

            {/* Target Community Selector */}
            {(!lockCommunity || communities.length > 1) && (
              <div className="space-y-1.5">
                <Label htmlFor="post-community" className="flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Community</span>
                  <span className="text-destructive">*</span>
                </Label>
                <Controller
                  name="communitySlug"
                  control={form.control}
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={(val) => {
                        field.onChange(val);
                        form.setValue("eventId", "");
                      }}
                      disabled={lockCommunity}
                    >
                      <SelectTrigger id="post-community" className="w-full">
                        <SelectValue placeholder="Select community" />
                      </SelectTrigger>
                      <SelectContent>
                        {communities.map((c) => (
                          <SelectItem key={c.id} value={c.slug}>
                            <div className="flex items-center gap-2">
                              <span className="font-medium">{c.name}</span>
                              <span className="text-xs text-muted-foreground">({c.role})</span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                {form.formState.errors.communitySlug && (
                  <p className="text-xs text-destructive">
                    {form.formState.errors.communitySlug.message}
                  </p>
                )}
              </div>
            )}

            {/* Target Event Selector (when targetType === "event") */}
            {targetType === "event" && (
              <div className="space-y-1.5">
                <Label htmlFor="post-event" className="flex items-center gap-1.5">
                  <CalendarIcon className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Target Event</span>
                  <span className="text-destructive">*</span>
                </Label>
                {isLoadingEvents ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Loading events...</span>
                  </div>
                ) : communityEvents.length === 0 ? (
                  <p className="text-xs text-amber-600 dark:text-amber-400 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                    No events found in this community yet. Create an event first or post to the community feed instead.
                  </p>
                ) : (
                  <Controller
                    name="eventId"
                    control={form.control}
                    render={({ field }) => (
                      <Select value={field.value || ""} onValueChange={field.onChange}>
                        <SelectTrigger id="post-event" className="w-full">
                          <SelectValue placeholder="Select an event" />
                        </SelectTrigger>
                        <SelectContent>
                          {communityEvents.map((ev) => (
                            <SelectItem key={ev.id} value={ev.id}>
                              <span className="font-medium truncate">{ev.title}</span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
                {form.formState.errors.eventId && (
                  <p className="text-xs text-destructive">
                    {form.formState.errors.eventId.message}
                  </p>
                )}
              </div>
            )}

            {/* Post Title */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="post-title">Post Title (Optional)</Label>
                <span className="text-[11px] text-muted-foreground">
                  {(form.watch("title") || "").length}/150
                </span>
              </div>
              <Input
                id="post-title"
                maxLength={150}
                {...form.register("title")}
              />
              {form.formState.errors.title && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.title.message}
                </p>
              )}
            </div>

            {/* Post Content */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="post-content">Discussion &amp; Body Content</Label>
                <span className="text-[11px] text-muted-foreground">
                  {(form.watch("content") || "").length}/10,000
                </span>
              </div>
              <Textarea
                id="post-content"
                rows={5}
                maxLength={10000}
                {...form.register("content")}
              />
              {form.formState.errors.content && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.content.message}
                </p>
              )}
            </div>

            {/* Media / Image URL */}
            <div className="space-y-1.5">
              <Label htmlFor="post-mediaUrl" className="flex items-center gap-1.5">
                <ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Media / Image URL (Optional)</span>
              </Label>
              <Input
                id="post-mediaUrl"
                type="url"
                placeholder="https://images.unsplash.com/... or public image link"
                {...form.register("mediaUrl")}
              />
              {form.formState.errors.mediaUrl && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.mediaUrl.message}
                </p>
              )}

              {/* Live Media Thumbnail Preview */}
              {mediaUrlValue &&
                (mediaUrlValue.trim().startsWith("http") ||
                  mediaUrlValue.trim().startsWith("data:image/")) && (
                  <div className="relative mt-2 rounded-lg border overflow-hidden bg-muted/30 w-full max-h-48 flex items-center justify-center group">
                    <CroppedImage
                      src={mediaUrlValue.trim()}
                      alt="Post preview"
                      containerClassName="w-full h-44"
                      className="w-full h-44 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setCropModalOpen(true)}
                      className="absolute bottom-2 right-2 px-2.5 py-1 bg-neutral-900/85 hover:bg-neutral-900 text-amber-400 text-xs font-semibold rounded-md shadow-xs flex items-center gap-1.5 transition-colors cursor-pointer border border-amber-500/30"
                      title="Crop / Adjust Image"
                    >
                      <Crop className="h-3.5 w-3.5" />
                      <span>Crop / Adjust</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => form.setValue("mediaUrl", "")}
                      className="absolute top-2 right-2 p-1.5 bg-background/80 hover:bg-background rounded-full text-muted-foreground hover:text-foreground shadow-xs transition-colors cursor-pointer"
                      title="Remove image"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
            </div>

            {/* Tags */}
            <div className="space-y-1.5">
              <Label htmlFor="post-tags" className="flex items-center gap-1.5">
                <TagIcon className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Tags (Optional)</span>
              </Label>
              <Input
                id="post-tags"
                placeholder="announcement, discussion, updates (comma-separated, max 10)"
                {...form.register("tags")}
              />
              <p className="text-[11px] text-muted-foreground">
                Separate multiple tags with commas. e.g. <code>welcome, guide, updates</code>
              </p>
            </div>

            <DialogFooter className="pt-2 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={createPostMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  createPostMutation.isPending ||
                  (targetType === "event" && communityEvents.length === 0)
                }
                className="gap-2 bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
              >
                {createPostMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Publishing...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>Publish Post</span>
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Post Image Crop Modal */}
      {mediaUrlValue &&
        (mediaUrlValue.trim().startsWith("http") ||
          mediaUrlValue.trim().startsWith("data:image/")) && (
          <ImageCropModal
            open={cropModalOpen}
            imageUrl={mediaUrlValue.trim()}
            cropShape="rectangle"
            title="Crop Post Image"
            onConfirm={(croppedUrl) => {
              form.setValue("mediaUrl", croppedUrl);
              setCropModalOpen(false);
            }}
            onClose={() => setCropModalOpen(false)}
          />
        )}
    </>
  );
}
