import React from 'react';
import { LucideIcon } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}) => {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-6 text-center border border-dashed border-[#2A2E38] rounded-xl bg-[#16181E]">
      <div className="w-11 h-11 rounded-lg bg-[#20232C] border border-[#2D323E] flex items-center justify-center mb-4 text-[#8E92FF]">
        <Icon className="w-5 h-5" />
      </div>
      <h3 className="text-base font-semibold text-[#ECEEF2] mb-1.5">{title}</h3>
      <p className="text-sm text-[#9CA3B4] max-w-md leading-relaxed mb-5">
        {description}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8E92FF]"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
};
