import { afterEach, describe, expect, it } from 'vitest';
import {
  checkKnowledgeExpiry,
  answerGimiQuery,
  INITIAL_KNOWLEDGE_VAULT,
  saveStoredKnowledgeVault,
  searchVault,
} from './gimiStore';
import { createEmptyState } from '../../domain/emptyState';
import type { KnowledgeItem } from '../../domain/gimi';

// Fixed clock so the seeded vault promotion (expires 2026-10-15) is still active.
const createState = () => ({ ...createEmptyState(), demoClock: '2026-10-08T12:00:00-06:00' });

describe('gimiStore & logic engine', () => {
  it('correctly calculates expiration status and days remaining', () => {
    const referenceDate = '2026-10-08T12:00:00-06:00';

    // 1. Permanent item (no expiresAt)
    const permanentItem: KnowledgeItem = {
      id: 'p1',
      title: 'Permanent Rules',
      category: 'regulations',
      content: 'Rules',
      createdAt: '2026-01-01T00:00:00-06:00',
      expiresAt: null,
      tags: [],
      authorName: 'Admin',
    };
    expect(checkKnowledgeExpiry(permanentItem, referenceDate)).toEqual({
      status: 'active',
      daysRemaining: null,
    });

    // 2. Expiring soon item (within 7 days)
    const expiringSoonItem: KnowledgeItem = {
      ...permanentItem,
      expiresAt: '2026-10-12T23:59:59-06:00', // 5 days from reference
    };
    const soonResult = checkKnowledgeExpiry(expiringSoonItem, referenceDate);
    expect(soonResult.status).toBe('expiring_soon');
    expect(soonResult.daysRemaining).toBeLessThanOrEqual(7);
    expect(soonResult.daysRemaining).toBeGreaterThan(0);

    // 3. Expired item
    const expiredItem: KnowledgeItem = {
      ...permanentItem,
      expiresAt: '2026-10-05T00:00:00-06:00', // 3 days in the past
    };
    const expiredResult = checkKnowledgeExpiry(expiredItem, referenceDate);
    expect(expiredResult.status).toBe('expired');
    expect(expiredResult.daysRemaining).toBe(0);
  });

  it('answers promotion queries with active promotions and ignores expired ones', () => {
    const state = createState();
    const result = answerGimiQuery('¿Hay alguna promoción o descuento?', 'RECEPTION', state);

    expect(result.content).toContain('promociones vigentes');
    expect(result.content).toContain('Promoción de Otoño');
    // Ensure expired items (like Horario especial fin de año 2025) are excluded from active promos
    expect(result.content).not.toContain('Horario especial de fin de año 2025');
    expect(result.suggestions.length).toBeGreaterThan(0);
  });

  it('provides tailored business metrics for OWNER and front-desk guidance for RECEPTION', () => {
    const state = createState();

    const ownerResult = answerGimiQuery('¿Cómo van los socios y la asistencia?', 'OWNER', state);
    expect(ownerResult.content).toContain('Métricas de Dirección EvoGym');
    expect(ownerResult.content).toContain('Socios totales:');
    expect(ownerResult.content).toContain('Frecuencia promedio');

    const receptionResult = answerGimiQuery('¿Cómo van los socios?', 'RECEPTION', state);
    expect(receptionResult.content).toContain('socios activos');
    expect(receptionResult.content).toContain('asistencias');
  });

  it('answers questions about gloves, lockers, inventory and cash drawer correctly', () => {
    const state = createState();

    // Gloves & lockers
    const rentalsResult = answerGimiQuery('¿Cuánto cuesta la renta de casilleros y guantes?', 'RECEPTION', state);
    expect(rentalsResult.content).toContain('Guantes:');
    expect(rentalsResult.content).toContain('Casilleros:');

    // Inventory & Supplements
    const stockResult = answerGimiQuery('¿Qué suplementos y bebidas tenemos en stock?', 'RECEPTION', state);
    expect(stockResult.content).toContain('Proteína Whey');
    expect(stockResult.content).toContain('Creatina');

    // Shift & Cash rules
    const cashResult = answerGimiQuery('¿Cómo registro un gasto en la caja del turno?', 'RECEPTION', state);
    expect(cashResult.content).toContain('Procedimiento de Caja y Turnos');
    expect(cashResult.content).toContain('Gasto');
  });

  describe('answers from the knowledge vault', () => {
    afterEach(() => sessionStorage.clear());

    it('answers questions without a dedicated branch from matching vault items', () => {
      const result = answerGimiQuery('¿A qué hora es el sparring de los sábados?', 'RECEPTION', createState());
      expect(result.content).toContain('Horarios de clases de Box y Sparring guiado');
      expect(result.content).toContain('Sábados 10:00 AM a 12:00 PM');
    });

    it('says the vault has no answer instead of inventing one', () => {
      const result = answerGimiQuery('¿Se permiten mascotas?', 'RECEPTION', createState());
      expect(result.content).toContain('No encontré información sobre eso en la bóveda');
    });

    it('reflects vault edits in prices instead of hardcoded tariffs', () => {
      const edited = INITIAL_KNOWLEDGE_VAULT.map(item =>
        item.id === 'vault-04' ? { ...item, content: 'Gym Mensual: $650 MXN.' } : item
      );
      saveStoredKnowledgeVault(edited);
      const result = answerGimiQuery('¿Cuál es el precio de la membresía?', 'RECEPTION', createState());
      expect(result.content).toContain('$650 MXN');
      expect(result.content).not.toContain('$500 MXN');

      saveStoredKnowledgeVault([]);
      const empty = answerGimiQuery('¿Cuál es el precio de la membresía?', 'RECEPTION', createState());
      expect(empty.content).toContain('No hay tarifas vigentes registradas en la bóveda');
    });

    it('ranks vault items by shared topic words and ignores filler-only queries', () => {
      expect(searchVault('guantes de 16oz', INITIAL_KNOWLEDGE_VAULT)[0].id).toBe('vault-03');
      expect(searchVault('¿que hay?', INITIAL_KNOWLEDGE_VAULT)).toEqual([]);
    });
  });
});
