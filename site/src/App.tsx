import { Link, Navigate, Route, Routes, useLocation, useMatch, useParams } from 'react-router-dom';
import BuildSwitcher from './components/BuildSwitcher';
import QuickPicks from './components/QuickPicks';
import SearchBar from './components/SearchBar';
import Home from './pages/Home';
import BuildHome from './pages/BuildHome';
import EntityIndex from './pages/EntityIndex';
import EntityPage from './pages/EntityPage';
import NotFound from './pages/NotFound';
import PlayerStats from './pages/PlayerStats';
import PlayerEditor from './pages/PlayerEditor';
import WorldMap from './pages/WorldMap';
import Combinations from './pages/Combinations';
import Outfits from './pages/Outfits';
import InventoryPlanner from './pages/InventoryPlanner';
import TopicsIndex from './pages/TopicsIndex';
import { useShadowScroll } from './data/useShadowScroll';

function PreviousTopicsRoute() {
  const { build, id } = useParams();
  const location = useLocation();
  return <Navigate replace to={{ pathname: `/${build}/topics${id ? '/' + encodeURIComponent(id) : ''}`, search: location.search, hash: location.hash }} />;
}

export default function App() {
  useShadowScroll();
  const isWorldMap = useMatch('/:build/map');
  return (
    <div className={isWorldMap ? 'app app-world-map' : 'app'}>
      <header className="site-header">
        <Link to="/" className="brand"><img src="/assets/FusionFallWiki_simple_tiny.png" alt="FusionFall Wiki Logo" className="logo" width="162" height="64" /></Link>
        <QuickPicks />
        <BuildSwitcher />
        <SearchBar />
      </header>
      <main className="site-main">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/:build" element={<BuildHome />} />
          <Route path="/:build/combinations" element={<Combinations />} />
          <Route path="/:build/outfits" element={<Outfits />} />
          <Route path="/:build/inventory-planner" element={<InventoryPlanner />} />
          <Route path="/:build/map" element={<WorldMap />} />
          <Route path="/:build/player-editor" element={<PlayerEditor />} />
          <Route path="/:build/player-stats" element={<PlayerStats />} />
          <Route path="/:build/topics" element={<TopicsIndex />} />
          <Route path="/:build/other-information" element={<PreviousTopicsRoute />} />
          <Route path="/:build/other-information/:id" element={<PreviousTopicsRoute />} />
          <Route path="/:build/:type" element={<EntityIndex />} />
          <Route path="/:build/:type/:id" element={<EntityPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <footer className="site-footer">
        <a href="https://creativecommons.org/licenses/by-sa/3.0/" className="badge badge-category"
          aria-label="Player contributions license, CC BY-SA 3.0">CC BY-SA 3.0</a>
      </footer>
    </div>
  );
}
