import { MotionConfig } from 'framer-motion';
import { useLandingData } from './hooks/useLandingData';
import { LandingPage } from './pages/LandingPage';

/**
 * Root application shell with reduced-motion-respecting Framer Motion provider.
 */
export function App() {
  const { data, isLoading, error, serviceStatus, reload, refreshStatus } = useLandingData();

  return (
    <MotionConfig reducedMotion="user">
      <LandingPage
        data={data}
        isLoading={isLoading}
        error={error}
        serviceStatus={serviceStatus}
        onRetry={reload}
        onRefreshStatus={refreshStatus}
      />
    </MotionConfig>
  );
}

export default App;
