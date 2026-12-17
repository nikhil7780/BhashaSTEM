import QuizClientView from './client-view';

export default async function QuizPage({ params }: { params: Promise<{ quizId: string }> }) {
  const { quizId } = await params;
  return <QuizClientView quizId={quizId} />;
}
