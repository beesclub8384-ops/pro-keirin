import { redirect } from "next/navigation";

// 예전 "준비 중" 화면. 선수 정보는 /racers 에 있다
export default function PlayersPage() {
  redirect("/racers");
}
