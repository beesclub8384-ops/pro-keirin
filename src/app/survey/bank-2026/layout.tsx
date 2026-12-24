import type { Metadata } from 'next';
import { BANK_SURVEY_CLOSED } from '@/lib/survey/bank-survey-status';

export const metadata: Metadata = {
  title: '프로경륜선수노동조합 × 은행 금융협약 수요조사',
  description: '조합원 전용 익명 설문',
  robots: {
    index: false,
    follow: false,
    googleBot: {
      index: false,
      follow: false,
    },
  },
};

export default function SurveyLayout({ children }: { children: React.ReactNode }) {
  if (BANK_SURVEY_CLOSED) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-slate-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-lg p-8 max-w-md w-full text-center">
          <h1 className="text-xl font-bold text-slate-900 mb-3">설문이 마감되었습니다</h1>
          <p className="text-slate-600">
            은행 금융협약 수요조사는 2026년 5월 8일에 마감되었습니다. 참여해 주신 조합원 여러분께 감사드립니다.
          </p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
