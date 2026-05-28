import { Clock, CheckCircle, XCircle, AlertCircle } from "lucide-react";
import { Badge } from "./ui/badge.js";
import { cn } from "../lib/utils.js";
import { taskStageLabel } from "../stageLabels.js";

interface TaskStatusBadgeProps {
    status: string;
    className?: string;
    iconOnly?: boolean;
}

export function TaskStatusBadge({ status, className, iconOnly = false }: TaskStatusBadgeProps) {
    const getIconColor = (status: string) => {
        switch (status) {
            case "pending":
            case "created":
            case "clarifying":
            case "planning":
            case "waiting_user":
            case "waiting_permission":
                return "text-amber-600";
            case "running":
            case "executing":
            case "verifying":
                return "text-blue-600";
            case "completed":
            case "diff_ready":
            case "audit_passed":
            case "verified":
            case "pr_ready":
            case "pr_created":
                return "text-green-600";
            case "failed":
            case "cancelled":
                return "text-red-600";
            default:
                return "text-muted-foreground";
        }
    };

    const getIcon = (status: string) => {
        switch (status) {
            case "pending":
            case "created":
            case "clarifying":
            case "planning":
            case "waiting_user":
            case "waiting_permission":
                return <Clock className={cn("w-4 h-4", getIconColor(status))} />;
            case "running":
            case "executing":
            case "verifying":
                return <AlertCircle className={cn("w-4 h-4", getIconColor(status))} />;
            case "completed":
            case "diff_ready":
            case "audit_passed":
            case "verified":
            case "pr_ready":
            case "pr_created":
                return <CheckCircle className={cn("w-4 h-4", getIconColor(status))} />;
            case "failed":
            case "cancelled":
                return <XCircle className={cn("w-4 h-4", getIconColor(status))} />;
            default:
                return null;
        }
    };

    if (iconOnly) {
        return (
            <Badge 
                variant="outline" 
                className={cn(
                    "gap-0 p-1.5 rounded-full border-2 transition-colors bg-background text-foreground border-border hover:bg-muted",
                    className
                )}
                title={taskStageLabel(status)}
            >
                {getIcon(status)}
            </Badge>
        );
    } else {
        return (
            <Badge 
                variant="outline" 
                className={cn(
                    "gap-1 transition-colors bg-background text-foreground border-border hover:bg-muted",
                    className
                )}
            >
                {getIcon(status)}
                {taskStageLabel(status)}
            </Badge>
        );
    }
}
