import React, { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface AttendanceExpandableTextProps {
  text?: string | null;
  maxLength?: number;
  maxLines?: 2 | 3;
  className?: string;
  textClassName?: string;
  showMoreClassName?: string;
  showToggle?: boolean;
  style?: React.CSSProperties;
  onTextClick?: () => void;
  emptyFallback?: React.ReactNode;
}

/**
 * Renders attendance table cell text (Work Summary / Overdue) with a bounded
 * collapsed preview (line-clamp + controlled max-height) and an inline
 * Show more / Show less toggle that expands safely within its own cell.
 */
const AttendanceExpandableText: React.FC<AttendanceExpandableTextProps> = ({
  text,
  maxLength = 60,
  maxLines = 2,
  className,
  textClassName,
  showMoreClassName,
  showToggle = true,
  style,
  onTextClick,
  emptyFallback = null,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isDomOverflowing, setIsDomOverflowing] = useState(false);
  const textRef = useRef<HTMLDivElement | null>(null);
  const buttonTextRef = useRef<HTMLSpanElement | null>(null);

  const rawText = typeof text === "string" ? text : "";
  const isLengthOverflow = rawText.length > maxLength;
  const hasMultipleLines = rawText.split(/\r?\n/).length > maxLines;

  const displayedText =
    !isExpanded && isLengthOverflow
      ? `${rawText.substring(0, maxLength)}...`
      : rawText;

  useEffect(() => {
    setIsExpanded(false);
  }, [rawText]);

  useEffect(() => {
    const el = onTextClick ? buttonTextRef.current : textRef.current;
    if (!el || isExpanded) return;

    const checkOverflow = () => {
      // Detect visual overflow when wrapped wide characters or newlines clamp before maxLength
      setIsDomOverflowing(el.scrollHeight > el.clientHeight + 1);
    };

    checkOverflow();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(checkOverflow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [displayedText, isExpanded, maxLines, onTextClick]);

  if (!rawText) {
    return <>{emptyFallback}</>;
  }

  const canShowToggle =
    showToggle && (isLengthOverflow || hasMultipleLines || isDomOverflowing);

  const collapsedClasses =
    maxLines === 3
      ? "line-clamp-3 max-h-[4.95em] overflow-hidden"
      : "line-clamp-2 max-h-[3.35em] overflow-hidden";

  // Keep `.block` omitted while collapsed because `.block` overrides `.line-clamp-*` display: -webkit-box.
  const sharedTextClasses = cn(
    "w-full max-w-full min-w-0 leading-relaxed break-words [overflow-wrap:anywhere] whitespace-pre-wrap",
    textClassName,
    isExpanded ? "block" : collapsedClasses,
  );

  return (
    <div className={cn("w-full max-w-full min-w-0 text-left", className)}>
      {onTextClick ? (
        <button
          type="button"
          onClick={onTextClick}
          title={isExpanded ? undefined : rawText}
          className="w-full max-w-full min-w-0 text-left cursor-pointer hover:text-blue-600 dark:hover:text-blue-400 transition-colors focus:outline-none"
        >
          <span
            ref={buttonTextRef}
            className={sharedTextClasses}
            style={style}
          >
            {displayedText}
          </span>
        </button>
      ) : (
        <div
          ref={textRef}
          title={isExpanded ? undefined : rawText}
          className={sharedTextClasses}
          style={style}
        >
          {displayedText}
        </div>
      )}

      {canShowToggle && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsExpanded((prev) => !prev);
          }}
          className={cn(
            "mt-1 inline-flex items-center text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline focus:outline-none",
            showMoreClassName,
          )}
        >
          {isExpanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
};

export default AttendanceExpandableText;
