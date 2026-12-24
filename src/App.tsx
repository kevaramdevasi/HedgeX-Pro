import React from 'react';
import { TradingProvider, useTrading } from './context/TradingContext.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { Header } from './components/Header.tsx';
import { AccountStrip } from './components/AccountStrip.tsx';
import { DashboardHome } from './components/DashboardHome.tsx';
import { FuturesTerminal } from './components/FuturesTerminal.tsx';
import { OptionsTerminal } from './components/OptionsTerminal.tsx';
import { StrategyBuilder } from './components/StrategyBuilder.tsx';
import { HedgingTerminal } from './components/HedgingTerminal.tsx';
import { PortfolioRiskView } from './components/PortfolioRiskView.tsx';
import { PositionsPanel } from './components/PositionsPanel.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { AccountModal } from './components/AccountModal.tsx';
import { BasketDrawer } from './components/BasketDrawer.tsx';
import { ToastContainer } from './components/ToastContainer.tsx';

const TerminalShell: React.FC = () => {
  const { activeTab } = useTrading();

  return (
    <div className="min-h-screen bg-[#080D14] text-[#E8EDF5] flex flex-col">
      <Header />
      <AccountStrip />

      <main className="flex-1 w-full max-w-[1680px] mx-auto">
        {activeTab === 'dashboard' && <DashboardHome />}
        {activeTab === 'futures' && <FuturesTerminal />}
        {activeTab === 'options' && <OptionsTerminal />}
        {activeTab === 'strategies' && <StrategyBuilder />}
        {activeTab === 'hedging' && <HedgingTerminal />}
        {activeTab === 'portfolio' && <PortfolioRiskView />}
        {activeTab === 'history' && (
          <div className="p-3 lg:p-4">
            <PositionsPanel defaultTab="history" />
          </div>
        )}
      </main>

      <footer className="border-t border-white/[0.06] px-4 lg:px-6 py-3 text-[11px] text-[#8995A5] flex flex-wrap items-center justify-between gap-2">
        <span>HedgeX Pro · Simulated paper trading only — no real money orders, deposits, or withdrawals.</span>
        <span>Market data streamed live from Delta Exchange API.</span>
      </footer>

      <AuthModal />
      <AccountModal />
      <BasketDrawer />
      <ToastContainer />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <TradingProvider>
        <TerminalShell />
      </TradingProvider>
    </ErrorBoundary>
  );
}
