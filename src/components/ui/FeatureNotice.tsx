import React from 'react';
import { Info } from 'lucide-react';

interface FeatureNoticeProps {
  title: string;
  description: string;
}

export const FeatureNotice: React.FC<FeatureNoticeProps> = ({
  title,
  description,
}) => {
  return (
    <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-[#1A1C26] border border-[#2D3145] text-xs text-[#B3B9CC]">
      <Info className="w-4 h-4 text-[#8E92FF] shrink-0 mt-0.5" />
      <div className="space-y-0.5 leading-relaxed">
        <p className="font-medium text-[#DDE1EC]">{title}</p>
        <p className="text-[#9CA3B4]">{description}</p>
      </div>
    </div>
  );
};
