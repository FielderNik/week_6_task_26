export type YouTrackPeriodicSummary = {
  runtime?: {
    running?: boolean;
    periodMinutes?: number | null;
    nextRunAt?: string | null;
  };
  collectedAt?: string | null;
  query?: string | null;
  totals?: {
    total?: number;
    open?: number;
    resolved?: number;
    byProject?: Record<string, number>;
    byStatus?: Record<string, number>;
  } | null;
  changes?: {
    counts?: {
      added?: number;
      closed?: number;
      statusChanged?: number;
    };
    added?: YouTrackIssueChange[];
    closed?: YouTrackIssueChange[];
    statusChanged?: YouTrackStatusChange[];
  };
  lastRun?: {
    ok?: boolean;
    startedAt?: string;
    finishedAt?: string;
    issuesCount?: number;
    error?: string;
  } | null;
};

type YouTrackIssueChange = {
  readableId?: string;
  summary?: string;
  project?: {
    shortName?: string;
    name?: string;
  } | null;
};

type YouTrackStatusChange = YouTrackIssueChange & {
  oldStatus?: string | null;
  newStatus?: string | null;
};

export function parseMcpJsonContent<T>(result: { content?: Array<{ text?: string }> }): T {
  const text = result.content?.find((item) => typeof item.text === "string")?.text;

  if (!text) {
    throw new Error("MCP tool вернул пустой результат.");
  }

  return JSON.parse(text) as T;
}

export function getMcpResultErrorMessage(result: { error?: { message?: string }; content?: Array<{ text?: string }> }) {
  if (result.error?.message) {
    return result.error.message;
  }

  const text = result.content?.find((item) => typeof item.text === "string")?.text;

  if (!text) {
    return "MCP tool вернул ошибку.";
  }

  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } };
    return parsed.error?.message || text;
  } catch {
    return text;
  }
}

export function formatYouTrackPeriodicSummary(summary: YouTrackPeriodicSummary) {
  const totals = summary.totals;
  const changes = summary.changes;
  const counts = changes?.counts;
  const added = changes?.added || [];
  const closed = changes?.closed || [];
  const statusChanged = changes?.statusChanged || [];
  const lines = [
    "### YouTrack summary",
    "",
    summary.collectedAt ? `Сбор: ${formatDateTime(summary.collectedAt)}` : "Сбор еще не выполнялся.",
    summary.lastRun?.ok === false && summary.lastRun.error ? `Ошибка последнего запуска: ${summary.lastRun.error}` : "",
    totals
      ? `Всего задач: ${totals.total ?? 0}. Открыто: ${totals.open ?? 0}. Закрыто: ${totals.resolved ?? 0}.`
      : "Нет сохраненного снимка задач.",
    formatCountMap("По проектам", totals?.byProject),
    formatCountMap("По статусам", totals?.byStatus),
    "",
    `Изменения: новых ${counts?.added ?? added.length}, закрытых ${counts?.closed ?? closed.length}, смен статуса ${
      counts?.statusChanged ?? statusChanged.length
    }.`,
    formatIssueList("Новые задачи", added),
    formatIssueList("Закрытые задачи", closed),
    formatStatusChanges(statusChanged),
  ];

  return lines.filter(Boolean).join("\n");
}

export function getMinutesWord(value: number) {
  const mod10 = value % 10;
  const mod100 = value % 100;

  if (mod10 === 1 && mod100 !== 11) {
    return "минута";
  }

  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return "минуты";
  }

  return "минут";
}

function formatCountMap(title: string, value?: Record<string, number>) {
  const entries = Object.entries(value || {});

  if (entries.length === 0) {
    return "";
  }

  return `**${title}:** ${entries.map(([name, count]) => `${name}: ${count}`).join(", ")}`;
}

function formatIssueList(title: string, issues: YouTrackIssueChange[]) {
  if (issues.length === 0) {
    return "";
  }

  return [`\n${title}:`, ...issues.slice(0, 10).map((issue) => `- ${formatIssueChange(issue)}`)].join("\n");
}

function formatStatusChanges(changes: YouTrackStatusChange[]) {
  if (changes.length === 0) {
    return "";
  }

  return [
    "\nСмены статуса:",
    ...changes
      .slice(0, 10)
      .map(
        (issue) =>
          `- ${formatIssueChange(issue)}: ${issue.oldStatus || "unknown"} -> ${issue.newStatus || "unknown"}`,
      ),
  ].join("\n");
}

function formatIssueChange(issue: YouTrackIssueChange) {
  const project = issue.project?.shortName || issue.project?.name;
  const key = [project, issue.readableId].filter(Boolean).join("/");
  return `${key || "задача"}${issue.summary ? ` - ${issue.summary}` : ""}`;
}

function formatDateTime(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "short",
    timeStyle: "medium",
  }).format(date);
}
