import type { Metadata, Viewport } from "next";
import { VOTE_CLOSED } from "@/lib/vote-status";

// 투표 전용 레이아웃.
// - 기본 사이트 네비게이션/헤더/푸터는 LayoutShell 에서 /vote 경로를 제외하여 제거됨
// - 이 레이아웃은 다른 카테고리/링크 없이 투표 화면만 깨끗한 배경으로 표시한다
// - 공개 색인 방지(noindex): 투표 링크는 비공개 토큰 링크이므로 검색 노출 차단

export const metadata: Metadata = {
  title: "투표",
  robots: { index: false, follow: false },
};

// 모바일 뷰포트: 기기 너비에 맞추고 초기 배율 1 (텍스트/버튼이 의도한 크기로 표시)
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function VoteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (VOTE_CLOSED) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-lg">
          <h1 className="text-xl font-bold text-slate-900">투표가 마감되었습니다</h1>
        </div>
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-slate-50">
      {children}
    </div>
  );
}
