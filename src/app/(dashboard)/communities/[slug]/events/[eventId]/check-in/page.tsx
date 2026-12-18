"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Scanner, IDetectedBarcode, useDevices, type IScannerError } from "@yudiel/react-qr-scanner";
import { BarcodeDetector } from "barcode-detector/ponyfill";
import { isAxiosError } from "axios";
import {
  ArrowLeft,
  Camera,
  CameraOff,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  QrCode,
  Search,
  RefreshCw,
  Ticket,
  Users,
  Wallet,
  ShieldAlert,
  Loader2,
  KeyRound,
  Upload,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { apiGet, apiPost } from "@/lib/api-client";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface AttendeeUser {
  id: string;
  username: string;
  first_name?: string | null;
  last_name?: string | null;
  name?: string | null;
  email?: string | null;
  phone_number?: string | null;
  profile_picture_url?: string | null;
}

interface EventPaymentRecord {
  id: string;
  eventId: string;
  userId: string;
  txRef: string;
  provider: string;
  providerRef?: string | null;
  amount: number;
  currency: string;
  status: "pending" | "paid" | "failed" | "canceled";
  qrToken?: string | null;
  paidAt?: string | null;
  checkedInAt?: string | null;
  isActiveParticipant?: boolean;
  ownerShareAmount?: number | null;
  platformFeeAmount?: number | null;
  chapaSubaccountRef?: string | null;
  user?: AttendeeUser | null;
}

interface EventPaymentsAdminResponse {
  event: {
    id: string;
    title: string;
    startsAt: string;
    endsAt?: string | null;
    price?: number | null;
    currency: string;
    community: {
      id: string;
      name: string;
      slug: string;
    };
  };
  summary: {
    totalPaidCount: number;
    checkedInCount: number;
    pendingCheckInCount: number;
    canceledAfterPayingCount: number;
    totalRevenue: number;
    ownerShareTotal?: number;
    currency: string;
  };
  payout?: {
    configured: boolean;
    recipientName?: string | null;
    bankName?: string | null;
    accountNumber?: string | null;
    subaccountRef?: string | null;
  };
  payments: EventPaymentRecord[];
}

interface CheckInResponse {
  status: "checked_in" | "already_checked_in";
  alreadyCheckedIn: boolean;
  message: string;
  checkedInAt: string;
  attendee?: AttendeeUser | null;
  payment: EventPaymentRecord;
}

function getAttendeeDisplayName(user?: AttendeeUser | null): string {
  if (!user) return "Attendee";
  const full = `${user.first_name || ""} ${user.last_name || ""}`.trim();
  return full || user.name || `@${user.username}`;
}

export default function EventGateCheckInPage() {
  const params = useParams<{ slug: string; eventId: string }>();
  const slug = params?.slug as string;
  const eventId = params?.eventId as string;
  const queryClient = useQueryClient();

  const [scannerActive, setScannerActive] = React.useState(true);
  const [scannerMountKey, setScannerMountKey] = React.useState(0);
  const [selectedDeviceId, setSelectedDeviceId] = React.useState<string>("");
  const [cameraError, setCameraError] = React.useState<IScannerError | null>(null);
  const [isRequestingCamera, setIsRequestingCamera] = React.useState(false);
  const [isScanningImage, setIsScanningImage] = React.useState(false);
  const noopSubscribe = React.useCallback(() => () => {}, []);
  const isSecureContext = React.useSyncExternalStore(
    noopSubscribe,
    () => window.isSecureContext,
    () => true,
  );
  const insecureOrigin = React.useSyncExternalStore(
    noopSubscribe,
    () => (window.isSecureContext ? "" : window.location.origin),
    () => "",
  );
  const localhostFallbackUrl = React.useSyncExternalStore(
    noopSubscribe,
    () => {
      if (window.isSecureContext) return "";
      const isLoopback =
        window.location.hostname === "localhost" ||
        window.location.hostname === "127.0.0.1";
      if (isLoopback) return "";
      const portPart = window.location.port ? `:${window.location.port}` : "";
      const token = window.localStorage.getItem("bearer_token");
      const params = new URLSearchParams(window.location.search);
      if (token && !params.has("token") && !params.has("bearer_token")) {
        params.set("token", token);
      }
      const query = params.toString();
      return `http://localhost${portPart}${window.location.pathname}${query ? `?${query}` : ""}`;
    },
    () => "",
  );
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const rawDevices = useDevices();
  const usableDevices = React.useMemo(
    () => rawDevices.filter((device) => Boolean(device.deviceId)),
    [rawDevices],
  );
  const [manualCode, setManualCode] = React.useState("");
  const [compIdentifier, setCompIdentifier] = React.useState("");
  const [searchQuery, setSearchQuery] = React.useState("");

  const cameraConstraints = React.useMemo<MediaTrackConstraints>(() => {
    if (selectedDeviceId) {
      return {
        deviceId: { exact: selectedDeviceId },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      };
    }
    return {
      facingMode: { ideal: "environment" },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    };
  }, [selectedDeviceId]);

  const mapCameraMediaError = React.useCallback((err: unknown): IScannerError => {
    if (
      typeof err === "object" &&
      err !== null &&
      "kind" in err &&
      "message" in err
    ) {
      return err as IScannerError;
    }

    const domErr = err as { name?: string; message?: string };
    const name = domErr?.name ?? "";
    const message =
      domErr?.message ??
      (err instanceof Error ? err.message : "Unable to access camera.");

    if (!window.isSecureContext) {
      return {
        kind: "insecure-context",
        message: "Camera access requires HTTPS or http://localhost.",
        cause: err,
      };
    }
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return {
        kind: "permission-denied",
        message:
          "Camera permission was denied or blocked by your browser or Windows Privacy settings.",
        cause: err,
      };
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return {
        kind: "no-camera",
        message: "No working camera device was detected on this PC.",
        cause: err,
      };
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return {
        kind: "in-use",
        message:
          "The camera is currently in use by another application or browser tab.",
        cause: err,
      };
    }
    if (name === "OverconstrainedError") {
      return {
        kind: "overconstrained",
        message:
          "The selected camera could not match the requested video constraints.",
        cause: err,
      };
    }
    return {
      kind: "unknown",
      message,
      cause: err,
    };
  }, []);

  const handleRequestCamera = React.useCallback(async () => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCameraError({
        kind: window.isSecureContext ? "unsupported" : "insecure-context",
        message: window.isSecureContext
          ? "This browser does not support camera capture (navigator.mediaDevices.getUserMedia)."
          : "Camera access is disabled on plain HTTP LAN addresses. Open this page on http://localhost.",
        cause: null,
      });
      return;
    }

    setIsRequestingCamera(true);
    try {
      const probeConstraints: MediaStreamConstraints = {
        video: selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : true,
      };
      const stream = await navigator.mediaDevices.getUserMedia(probeConstraints);
      stream.getTracks().forEach((track) => track.stop());
      setCameraError(null);
      setScannerActive(true);
      setScannerMountKey((prev) => prev + 1);
      toast.success("Camera permission granted. Starting scanner...");
    } catch (err) {
      const mapped = mapCameraMediaError(err);
      setCameraError(mapped);
      toast.error(mapped.message);
    } finally {
      setIsRequestingCamera(false);
    }
  }, [mapCameraMediaError, selectedDeviceId]);

  const decodeQrFromImageFile = React.useCallback(async (file: File) => {
    let bitmap: ImageBitmap | null = null;
    try {
      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      bitmap = await createImageBitmap(file);
      const results = await detector.detect(bitmap);
      return results[0]?.rawValue?.trim() ?? null;
    } finally {
      bitmap?.close();
    }
  }, []);
  const [lastScanResult, setLastScanResult] = React.useState<{
    kind: "success" | "warning" | "error";
    title: string;
    message: string;
    attendee?: AttendeeUser | null;
    txRef?: string;
    amount?: number;
    currency?: string;
    checkedInAt?: string;
  } | null>(null);

  // Deduplicate rapid repeated camera frames for the same QR string
  const lastScannedRef = React.useRef<{ value: string; at: number } | null>(null);

  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery<EventPaymentsAdminResponse>({
    queryKey: ["eventPaymentsAdmin", eventId],
    queryFn: () => apiGet<EventPaymentsAdminResponse>(`/admin/events/${eventId}/payments`),
    enabled: Boolean(eventId),
  });

  const checkInMutation = useMutation({
    mutationFn: (qrData: string) =>
      apiPost<CheckInResponse>(`/admin/events/${eventId}/check-in`, { qrData }),
    onSuccess: (res) => {
      if (res.alreadyCheckedIn || res.status === "already_checked_in") {
        setLastScanResult({
          kind: "warning",
          title: "Already Checked In",
          message: res.message,
          attendee: res.attendee,
          txRef: res.payment?.txRef,
          amount: res.payment?.amount,
          currency: res.payment?.currency,
          checkedInAt: res.checkedInAt,
        });
        toast.warning(res.message);
      } else {
        setLastScanResult({
          kind: "success",
          title: "Check-In Approved",
          message: `${getAttendeeDisplayName(res.attendee)} is cleared for entry.`,
          attendee: res.attendee,
          txRef: res.payment?.txRef,
          amount: res.payment?.amount,
          currency: res.payment?.currency,
          checkedInAt: res.checkedInAt,
        });
        toast.success(`Checked in ${getAttendeeDisplayName(res.attendee)}`);
      }
      setManualCode("");
      queryClient.invalidateQueries({ queryKey: ["eventPaymentsAdmin", eventId] });
    },
    onError: (err) => {
      let msg = "Invalid ticket or check-in failed.";
      if (isAxiosError(err)) {
        msg = err.response?.data?.error?.message || msg;
      }
      setLastScanResult({
        kind: "error",
        title: "Entry Denied",
        message: msg,
      });
      toast.error(msg);
    },
  });

  const grantPassMutation = useMutation({
    mutationFn: (identifier: string) =>
      apiPost<{ message?: string; alreadyPaid?: boolean }>(
        `/admin/events/${eventId}/grant-pass`,
        { identifier },
      ),
    onSuccess: (res) => {
      toast.success(res?.message || "Complimentary QR pass issued!");
      setCompIdentifier("");
      queryClient.invalidateQueries({ queryKey: ["eventPaymentsAdmin", eventId] });
    },
    onError: (err) => {
      let msg = "Could not issue complimentary pass.";
      if (isAxiosError(err)) {
        msg = err.response?.data?.error?.message || msg;
      }
      toast.error(msg);
    },
  });

  const handleDetectedScan = React.useCallback(
    (detectedCodes: IDetectedBarcode[]) => {
      const firstRaw = detectedCodes?.[0]?.rawValue?.trim();
      if (!firstRaw || checkInMutation.isPending) return;

      const now = Date.now();
      if (
        lastScannedRef.current &&
        lastScannedRef.current.value === firstRaw &&
        now - lastScannedRef.current.at < 3500
      ) {
        return;
      }

      lastScannedRef.current = { value: firstRaw, at: now };
      checkInMutation.mutate(firstRaw);
    },
    [checkInMutation]
  );

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualCode.trim();
    if (!trimmed || checkInMutation.isPending) return;
    checkInMutation.mutate(trimmed);
  };

  const filteredPayments = React.useMemo(() => {
    const list = data?.payments || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) => {
      const name = getAttendeeDisplayName(p.user).toLowerCase();
      const uname = (p.user?.username || "").toLowerCase();
      const tx = (p.txRef || "").toLowerCase();
      const email = (p.user?.email || "").toLowerCase();
      return name.includes(q) || uname.includes(q) || tx.includes(q) || email.includes(q);
    });
  }, [data?.payments, searchQuery]);

  if (isError) {
    const axiosErr = error as { response?: { status?: number; data?: { error?: { message?: string } } } };
    const isForbidden = axiosErr?.response?.status === 403;
    return (
      <div className="container mx-auto max-w-3xl py-12 px-4">
        <Card className="border-destructive/40">
          <CardHeader className="text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <ShieldAlert className="h-7 w-7" />
            </div>
            <CardTitle>{isForbidden ? "Access Denied" : "Could not load gate check-in"}</CardTitle>
            <CardDescription>
              {axiosErr?.response?.data?.error?.message ||
                "Only community owners, admins, and moderators can scan event tickets."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <Button render={<Link href={`/communities/${slug}/events`} />}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Events
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex-1 space-y-6 max-w-7xl mx-auto w-full">
      {/* Header */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              render={<Link href={`/communities/${slug}/events`} />}
              className="px-2"
            >
              <ArrowLeft className="h-4 w-4 mr-1" />
              Events
            </Button>
          </div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight flex items-center gap-2.5">
            <QrCode className="h-7 w-7 text-primary" />
            <span>Gate Check-In Scanner</span>
          </h1>
          <p className="text-sm text-muted-foreground">
            {isLoading
              ? "Loading event details..."
              : `${data?.event.title} • Gate check-in`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            className="gap-1.5"
          >
            <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
            <span>Refresh List</span>
          </Button>
          <Button
            variant={scannerActive ? "secondary" : "default"}
            size="sm"
            onClick={() => setScannerActive((prev) => !prev)}
            className="gap-1.5"
          >
            {scannerActive ? (
              <>
                <CameraOff className="h-4 w-4" />
                <span>Pause Camera</span>
              </>
            ) : (
              <>
                <Camera className="h-4 w-4" />
                <span>Resume Camera</span>
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Paid Tickets</p>
              {isLoading ? (
                <Skeleton className="h-7 w-14 mt-1" />
              ) : (
                <p className="text-2xl font-bold">{data?.summary.totalPaidCount ?? 0}</p>
              )}
            </div>
            <div className="h-10 w-10 rounded-full bg-primary/10 text-primary flex items-center justify-center">
              <Ticket className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Checked In</p>
              {isLoading ? (
                <Skeleton className="h-7 w-14 mt-1" />
              ) : (
                <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                  {data?.summary.checkedInCount ?? 0}
                </p>
              )}
            </div>
            <div className="h-10 w-10 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <CheckCircle2 className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Waiting at Gate</p>
              {isLoading ? (
                <Skeleton className="h-7 w-14 mt-1" />
              ) : (
                <p className="text-2xl font-bold">{data?.summary.pendingCheckInCount ?? 0}</p>
              )}
            </div>
            <div className="h-10 w-10 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Users className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Owner Payout Revenue</p>
              {isLoading ? (
                <Skeleton className="h-7 w-24 mt-1" />
              ) : (
                <>
                  <p className="text-2xl font-bold">
                    {data?.summary.ownerShareTotal ?? data?.summary.totalRevenue ?? 0}{" "}
                    {data?.summary.currency || "ETB"}
                  </p>
                  <p className="text-[11px] text-muted-foreground truncate max-w-[170px]">
                    {data?.payout?.configured
                      ? `Via ${data.payout.bankName || "Chapa"} (${data.payout.accountNumber || "linked"})`
                      : "Routed to community owner"}
                  </p>
                </>
              )}
            </div>
            <div className="h-10 w-10 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Wallet className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Scanner + Live Verification Result */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Open-Source Webcam QR Scanner + Manual Code Input */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Camera className="h-5 w-5 text-primary" />
              Scan Attendee QR Pass
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!isSecureContext && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-2">
                <div className="flex items-start gap-2 text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      Camera blocked because this page is opened over HTTP ({insecureOrigin || "non-localhost"})
                    </p>
                    <p className="text-muted-foreground">
                      Browsers never prompt for camera permission on plain HTTP LAN IP addresses. Open the admin dashboard on{" "}
                      <span className="font-mono font-medium text-foreground">localhost</span> to enable your PC webcam, or upload a QR image below.
                    </p>
                  </div>
                </div>
                {localhostFallbackUrl && (
                  <a
                    href={localhostFallbackUrl}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-amber-600 px-3 text-xs font-medium text-white hover:bg-amber-700 transition-colors"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open on localhost (Preserves Login)
                  </a>
                )}
              </div>
            )}

            {usableDevices.length > 0 && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">
                  Camera Device
                </label>
                <Select
                  value={selectedDeviceId || "__auto__"}
                  onValueChange={(value) => {
                    if (typeof value !== "string") return;
                    setSelectedDeviceId(value === "__auto__" ? "" : value);
                    setCameraError(null);
                    setScannerActive(true);
                    setScannerMountKey((prev) => prev + 1);
                  }}
                >
                  <SelectTrigger className="w-full text-xs">
                    <SelectValue placeholder="Choose camera">
                      {(value: string | null) => {
                        if (!value || value === "__auto__") {
                          return "Auto (Default Browser Camera)";
                        }
                        const idx = usableDevices.findIndex(
                          (device) => device.deviceId === value,
                        );
                        if (idx === -1) return "Selected Camera";
                        return usableDevices[idx].label || `Camera ${idx + 1}`;
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__auto__" label="Auto (Default Browser Camera)">
                      Auto (Default Browser Camera)
                    </SelectItem>
                    {usableDevices.map((device, index) => {
                      const label = device.label || `Camera ${index + 1}`;
                      return (
                        <SelectItem key={device.deviceId} value={device.deviceId} label={label}>
                          {label}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="relative overflow-hidden rounded-xl border bg-black aspect-square max-h-[340px] w-full flex items-center justify-center">
              {!isSecureContext ? (
                <div className="text-center p-6 text-muted-foreground space-y-2">
                  <CameraOff className="h-10 w-10 mx-auto text-amber-400 opacity-80" />
                  <p className="text-sm font-medium text-white">
                    Insecure origin blocks camera access
                  </p>
                  <p className="text-xs text-zinc-400">
                    Use the localhost link above, or upload a QR image below.
                  </p>
                </div>
              ) : cameraError ? (
                <div className="text-center p-5 space-y-3 max-w-xs">
                  <CameraOff className="h-10 w-10 mx-auto text-rose-400" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-white">
                      Camera could not start ({cameraError.kind})
                    </p>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      {cameraError.message}
                    </p>
                    {cameraError.kind === "permission-denied" && (
                      <p className="text-[11px] text-zinc-400 pt-1">
                        Tip: Click the camera/lock icon in your browser&apos;s address bar to Allow Camera, and verify Windows Privacy → Camera is turned on.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={handleRequestCamera}
                      disabled={isRequestingCamera}
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                    >
                      {isRequestingCamera ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Camera className="h-3.5 w-3.5" />
                      )}
                      Enable / Retry Camera
                    </button>
                    {selectedDeviceId && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDeviceId("");
                          setCameraError(null);
                          setScannerMountKey((prev) => prev + 1);
                        }}
                        className="inline-flex h-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                      >
                        Reset Camera
                      </button>
                    )}
                  </div>
                </div>
              ) : scannerActive ? (
                <Scanner
                  key={scannerMountKey}
                  onScan={(codes) => {
                    setCameraError(null);
                    handleDetectedScan(codes);
                  }}
                  onError={(err) => {
                    console.warn("QR Scanner camera error:", err);
                    setCameraError(mapCameraMediaError(err));
                  }}
                  paused={!scannerActive}
                  constraints={cameraConstraints}
                  startTimeoutMs={10000}
                  components={{
                    finder: true,
                    torch: true,
                  }}
                  styles={{
                    container: { width: "100%", height: "100%" },
                  }}
                />
              ) : (
                <div className="text-center p-6 text-muted-foreground space-y-2">
                  <CameraOff className="h-10 w-10 mx-auto opacity-60" />
                  <p className="text-sm">Camera paused</p>
                </div>
              )}

              {checkInMutation.isPending && (
                <div className="absolute inset-0 bg-background/70 backdrop-blur-xs flex items-center justify-center gap-2 text-sm font-medium">
                  <Loader2 className="h-5 w-5 animate-spin text-primary" />
                  Verifying ticket...
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRequestCamera}
                disabled={isRequestingCamera || !isSecureContext}
                className="inline-flex h-8 flex-1 min-w-[140px] items-center justify-center gap-1.5 rounded-lg border border-input bg-background px-3 text-xs font-medium hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
              >
                {isRequestingCamera ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Request / Restart Camera
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;

                  setIsScanningImage(true);
                  try {
                    const rawValue = await decodeQrFromImageFile(file);
                    if (!rawValue) {
                      toast.error(
                        "No QR code found in that image. Try cropping closer to the QR pass or paste the code below.",
                      );
                      return;
                    }
                    toast.info("QR code read from image. Verifying ticket...");
                    checkInMutation.mutate(rawValue);
                  } catch (err) {
                    console.warn("Image QR decode failed:", err);
                    toast.error(
                      "Could not read QR code from that image. Make sure it is a clear PNG/JPG screenshot.",
                    );
                  } finally {
                    setIsScanningImage(false);
                  }
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isScanningImage || checkInMutation.isPending}
                className="inline-flex h-8 flex-1 min-w-[140px] items-center justify-center gap-1.5 rounded-lg border border-input bg-background px-3 text-xs font-medium hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
              >
                {isScanningImage ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                Scan QR Image
              </button>
            </div>

            <form onSubmit={handleManualSubmit} className="space-y-2 pt-2 border-t">
              <Label htmlFor="manual-qr" className="text-xs font-medium flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                Manual Code / Ref
              </Label>
              <div className="flex gap-2">
                <Input
                  id="manual-qr"
                  placeholder="Paste code or ref..."
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                />
                <Button type="submit" disabled={!manualCode.trim() || checkInMutation.isPending}>
                  Verify
                </Button>
              </div>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!compIdentifier.trim() || grantPassMutation.isPending) return;
                grantPassMutation.mutate(compIdentifier.trim());
              }}
              className="space-y-2 pt-3 border-t"
            >
              <Label htmlFor="comp-identifier" className="text-xs font-medium flex items-center gap-1.5">
                <Ticket className="h-3.5 w-3.5 text-primary" />
                Free Invites
              </Label>
              <div className="flex gap-2">
                <Input
                  id="comp-identifier"
                  placeholder="@username or phone"
                  value={compIdentifier}
                  onChange={(e) => setCompIdentifier(e.target.value)}
                />
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={!compIdentifier.trim() || grantPassMutation.isPending}
                >
                  {grantPassMutation.isPending ? "Issuing..." : "Grant Pass"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Right: Scan Result Banner + Paid Attendees Table */}
        <div className="lg:col-span-7 space-y-6">
          {lastScanResult && (
            <Card
              className={
                lastScanResult.kind === "success"
                  ? "border-emerald-500/50 bg-emerald-500/5"
                  : lastScanResult.kind === "warning"
                  ? "border-amber-500/50 bg-amber-500/5"
                  : "border-destructive/50 bg-destructive/5"
              }
            >
              <CardContent className="p-4 flex items-start gap-3">
                {lastScanResult.kind === "success" ? (
                  <CheckCircle2 className="h-6 w-6 text-emerald-600 shrink-0 mt-0.5" />
                ) : lastScanResult.kind === "warning" ? (
                  <AlertTriangle className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="h-6 w-6 text-destructive shrink-0 mt-0.5" />
                )}
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold text-base">{lastScanResult.title}</h3>
                    {lastScanResult.amount !== undefined && (
                      <Badge variant="outline">
                        {lastScanResult.amount} {lastScanResult.currency}
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">{lastScanResult.message}</p>
                  {lastScanResult.attendee && (
                    <div className="flex items-center gap-2 pt-2">
                      <Avatar className="h-8 w-8">
                        <AvatarImage
                          src={lastScanResult.attendee.profile_picture_url || undefined}
                        />
                        <AvatarFallback>
                          {getAttendeeDisplayName(lastScanResult.attendee).slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="text-xs">
                        <div className="font-semibold">
                          {getAttendeeDisplayName(lastScanResult.attendee)}
                        </div>
                        <div className="text-muted-foreground">
                          @{lastScanResult.attendee.username}
                          {lastScanResult.txRef ? ` • ${lastScanResult.txRef}` : ""}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <CardTitle className="text-lg">Gate Passes &amp; Attendees</CardTitle>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search attendee..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-9 h-9"
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {isLoading ? (
                <div className="p-6 space-y-3">
                  {[1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-12 w-full" />
                  ))}
                </div>
              ) : filteredPayments.length === 0 ? (
                <div className="py-12 px-4 text-center text-sm text-muted-foreground">
                  No paid tickets recorded yet for this event.
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Attendee</TableHead>
                      <TableHead>Amount &amp; Ref</TableHead>
                      <TableHead>Gate Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredPayments.map((payment) => {
                      const displayName = getAttendeeDisplayName(payment.user);
                      return (
                        <TableRow key={payment.id}>
                          <TableCell>
                            <div className="flex items-center gap-2.5">
                              <Avatar className="h-8 w-8">
                                <AvatarImage
                                  src={payment.user?.profile_picture_url || undefined}
                                />
                                <AvatarFallback>
                                  {displayName.slice(0, 2).toUpperCase()}
                                </AvatarFallback>
                              </Avatar>
                              <div className="min-w-0">
                                <div className="font-medium text-sm truncate">
                                  {displayName}
                                </div>
                                <div className="text-xs text-muted-foreground truncate">
                                  @{payment.user?.username || "user"}
                                </div>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1.5 text-sm font-medium">
                              <span>
                                {payment.provider === "owner_comp"
                                  ? "Free (Comp)"
                                  : payment.provider === "free_rsvp"
                                  ? "Free RSVP"
                                  : `${payment.amount} ${payment.currency}`}
                              </span>
                              {payment.provider === "owner_comp" ? (
                                <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                  Owner Comp
                                </Badge>
                              ) : payment.provider === "free_rsvp" ? (
                                <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                  Free Event
                                </Badge>
                              ) : payment.provider === "telebirr_direct" ? (
                                <Badge className="bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 text-[10px] px-1.5 py-0">
                                  Telebirr Real
                                </Badge>
                              ) : null}
                            </div>
                            <div className="text-[11px] font-mono text-muted-foreground truncate max-w-[160px]">
                              {payment.txRef}
                            </div>
                          </TableCell>
                          <TableCell>
                            {payment.checkedInAt ? (
                              <Badge className="bg-emerald-600 text-white text-xs">
                                Checked In
                              </Badge>
                            ) : !payment.isActiveParticipant ? (
                              <Badge variant="outline" className="text-amber-600 border-amber-500/40 text-xs">
                                Canceled RSVP
                              </Badge>
                            ) : (
                              <Badge variant="secondary" className="text-xs">
                                Ready for Gate
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {!payment.checkedInAt && payment.isActiveParticipant && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={checkInMutation.isPending}
                                onClick={() =>
                                  checkInMutation.mutate(payment.qrToken || payment.txRef)
                                }
                              >
                                Check In
                              </Button>
                            )}
                            {payment.checkedInAt && (
                              <span className="text-xs text-muted-foreground">
                                {new Date(payment.checkedInAt).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
