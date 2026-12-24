import HeroSection from "@/components/HeroSection";
import UpcomingRaces from "@/components/UpcomingRaces";

export default function Home() {
  return (
    <>
      {/* 섹션 1: 데이터 대시보드 히어로 */}
      <HeroSection />

      {/* 섹션 2: 다가오는 경주 */}
      <UpcomingRaces />
    </>
  );
}
