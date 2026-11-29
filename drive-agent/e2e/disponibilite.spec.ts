// DRV-635 de bout en bout : « introuvable à la recherche » n'est pas « indisponible », et le panier tranche la disponibilité. Le faux site a
// un moteur à apostrophe stricte (comme le vrai : « c'est » et « cest » retrouvent « C'est », « c est » ne trouve rien) et deux modes de stock nul :
// « disponibilité trompeuse » (la fiche dit « Bientôt disponible », le panier accepte, comme le site mobile) et « vraie rupture » (le panier refuse).
import { openWithFragment, returnedResult, returnsToRepas } from './support/agent'
import { expectPoliteAgent } from './support/cadence'
import { expect, test } from './support/fixtures'
import { fresh, known, planOf, product } from './support/plans'
import type { FakeLeclerc } from '../fake-leclerc/server'

/** Les mots cherchés, dans l'ordre des requêtes du faux site. */
const searches = (fake: FakeLeclerc): string[] =>
  fake
    .paced()
    .filter((call) => call.kind === 'search')
    .map((call) => call.detail ?? '')

/** Gâteaux C'est Nous Pépites (1000034, en stock, apostrophe) et Céréales fourrées P'tit Fermier (1000033, stock nul, apostrophe). */
const CAKES = 1000034
const CEREALS = 1000033
const GRAMS = { quantity: 900, unitSymbol: 'g', dimension: 'WEIGHT', baseFactor: 1 } as const

test.describe('la recherche d’un libellé qui porte une apostrophe (moteur à apostrophe stricte)', () => {
  test('le libellé tel quel le retrouve : une recherche, une écriture, rien demandé, jamais « c est »', async ({
    page,
    fake,
    agentCode,
  }) => {
    // Given
    fake.setBehavior({ strictApostrophe: true })
    await openWithFragment(
      page,
      fake,
      agentCode,
      planOf([known('gateaux', 'Gâteaux', [product(CAKES, 2)])]),
    )

    // When
    await returnsToRepas(page, fake)

    // Then
    expect(searches(fake)).toEqual(["Gâteaux C'est Nous Pépites 300 g"])
    expect(fake.cart()).toEqual({ [CAKES]: 2 })
    expectPoliteAgent(fake)
    expect(await returnedResult(page, fake)).toMatchObject({
      outcome: 'completed',
      lines: [{ outcome: 'ADDED', productId: String(CAKES), quantity: 2, usedRank: 1 }],
    })
  })

  test('un libellé périmé que seule la forme la plus simple retrouve : cinq recherches au plus, l’apostrophe est retirée et jamais remplacée par une espace', async ({
    page,
    fake,
    agentCode,
  }) => {
    // Given : le libellé mémorisé porte une mention (« Édition limitée ») que le site n'a plus
    fake.setBehavior({ strictApostrophe: true })
    const stale = {
      ...product(CAKES, 1),
      label: 'Gâteaux C’est Nous Pépites 300 g Édition limitée',
    }
    await openWithFragment(page, fake, agentCode, planOf([known('gateaux', 'Gâteaux', [stale])]))

    // When
    await returnsToRepas(page, fake)

    // Then : le libellé, ses quatre formes (la dernière le retrouve), puis l'écriture
    const asked = searches(fake)
    expect(asked).toEqual([
      'Gâteaux C’est Nous Pépites 300 g Édition limitée',
      "gateaux c'est nous pepites 300 g edition limitee",
      'gateaux cest nous pepites 300 g edition limitee',
      'gateaux cest nous pepites edition limitee',
      'gateaux pepites',
    ])
    expect(asked.some((query) => /\bc est\b/i.test(query))).toBe(false)
    expect(fake.cart()).toEqual({ [CAKES]: 1 })
    expect(fake.paced().map((call) => call.kind)).toEqual([
      'search',
      'search',
      'search',
      'search',
      'search',
      'cart',
    ])
    expectPoliteAgent(fake)
    expect(await returnedResult(page, fake)).toMatchObject({
      lines: [{ outcome: 'ADDED', productId: String(CAKES), usedRank: 1 }],
    })
  })
})

test.describe('« Bientôt disponible » : le panier tranche', () => {
  test('disponibilité trompeuse, produit habituel : tenté une fois, accepté, au panier sans rien demander', async ({
    page,
    fake,
    agentCode,
  }) => {
    // Given : la fiche dit stock nul et « Bientôt disponible », le panier accepte (comme le site mobile)
    fake.setBehavior({ availability: 'misleading' })
    await openWithFragment(
      page,
      fake,
      agentCode,
      planOf([known('cereales', 'Céréales', [product(CEREALS, 2)])]),
    )

    // When
    await returnsToRepas(page, fake)

    // Then : la quantité calculée de d'habitude, une recherche et une écriture
    expect(fake.cart()).toEqual({ [CEREALS]: 2 })
    expect(fake.paced().map((call) => call.kind)).toEqual(['search', 'cart'])
    expectPoliteAgent(fake)
    expect(await returnedResult(page, fake)).toMatchObject({
      outcome: 'completed',
      lines: [{ outcome: 'ADDED', productId: String(CEREALS), quantity: 2, usedRank: 1 }],
    })
  })

  test('disponibilité trompeuse, nouveau produit : la fiche en rupture n’est pas proposée, « rien de disponible » avec la recherche préremplie, aucune écriture (DRV-772)', async ({
    page,
    fake,
    agentCode,
  }) => {
    // Given : la fiche dit stock nul et « Bientôt disponible » (le panier l'accepterait, comme le site mobile) : on ne la propose plus
    fake.setBehavior({ availability: 'misleading' })
    await openWithFragment(
      page,
      fake,
      agentCode,
      planOf([fresh('cereales', 'Céréales', { searchQuery: 'cereales', needed: GRAMS })]),
    )

    // When
    await expect(
      page.getByText('Aucun produit trouvé pour « cereales ». Essaie un autre mot.'),
    ).toBeVisible()

    // Then : aucune fiche, la recherche préremplie, l'article peut être passé ; rien n'est écrit au panier
    await expect(page.getByRole('listitem').filter({ hasText: 'Céréales fourrées' })).toHaveCount(0)
    await expect(page.getByLabel('Chercher autre chose')).toHaveValue('cereales')
    await page.getByRole('button', { name: 'Pas cette fois' }).click()
    await returnsToRepas(page, fake)
    expect(fake.cart()).toEqual({})
    expectPoliteAgent(fake)
    expect(await returnedResult(page, fake)).toMatchObject({
      lines: [{ ingredientSlug: 'cereales', outcome: 'SKIPPED' }],
    })
  })

  test('une recherche qui rend un produit en rupture et d’autres en stock : seuls les produits en stock sont proposés, le résultat n’a aucune clé de plus (DRV-772)', async ({
    page,
    fake,
    agentCode,
  }) => {
    // Given : de la farine, dont la T45 (1000002) est en rupture au faux site
    await openWithFragment(
      page,
      fake,
      agentCode,
      planOf([fresh('farine', 'Farine', { needed: GRAMS })]),
    )

    // When
    await expect(page.getByText('Résultats pour « farine »', { exact: true })).toBeVisible()

    // Then : la T45 n'est pas là, la T55 y est
    await expect(page.getByRole('listitem').filter({ hasText: 'Farine de blé T45' })).toHaveCount(0)
    await expect(page.getByText('Plus en stock')).toHaveCount(0)
    await page
      .getByRole('listitem')
      .filter({ hasText: 'Farine de blé T55' })
      .getByRole('button', { name: 'Choisir' })
      .click()
    await returnsToRepas(page, fake)
    const result = await returnedResult(page, fake)
    const chosen = (result as unknown as { lines: Record<string, unknown>[] }).lines[0] ?? {}
    expect(chosen).toMatchObject({ ingredientSlug: 'farine', outcome: 'CHOSEN' })
    expect(Object.keys(chosen).sort()).toEqual(
      ['ingredientSlug', 'outcome', 'placement', 'product', 'quantity'].sort(),
    )
    expectPoliteAgent(fake)
  })

  test('vraie rupture, produit habituel : une seule tentative, puis le produit n’est plus proposé ; « Pas cette fois » passe l’article et le passage continue (DRV-772)', async ({
    page,
    fake,
    agentCode,
  }) => {
    // Given : la fiche dit « Bientôt disponible » et le panier refuse
    fake.setBehavior({ availability: 'real-out' })
    await openWithFragment(
      page,
      fake,
      agentCode,
      planOf([
        known('cereales', 'Céréales', [product(CEREALS, 2)], {
          searchQuery: 'cereales',
          needed: GRAMS,
        }),
        fresh('sel', 'Sel', { needed: GRAMS }),
      ]),
    )

    // When : la phase A tente une fois l'écriture, le panier la refuse
    await expect(page.getByText('Ces produits ne sont plus disponibles')).toBeVisible()
    // (le produit est tenté UNE fois ; les formes dérivées de « cereales » ne rendent que des ruptures, donc d'autres recherches suivent)
    const kinds = fake.paced().map((call) => call.kind)
    expect(kinds.slice(0, 2)).toEqual(['search', 'cart'])
    expect(kinds.filter((kind) => kind === 'cart')).toHaveLength(1)

    // Then : le produit habituel n'est pas dans la liste (rien de disponible), l'article se passe
    await expect(page.getByText('Aucun produit trouvé pour « cereales »')).toBeVisible()
    await expect(page.getByRole('listitem').filter({ hasText: 'Céréales fourrées' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Pas cette fois' }).click()
    await expect(page.locator('.head strong')).toHaveText('Sel')
    await page.getByRole('button', { name: 'Pas cette fois' }).click()
    await returnsToRepas(page, fake)

    // And : le panier est vide, aucune ligne n'est enregistrée comme choisie
    expect(fake.cart()).toEqual({})
    const result = await returnedResult(page, fake)
    expect(JSON.stringify(result)).not.toContain('CHOSEN')
    expectPoliteAgent(fake)
  })

  test('disponible sur la fiche mais pas pris par le panier : même enregistrement, la raison dit que Leclerc n’en donne pas', async ({
    page,
    fake,
    agentCode,
  }) => {
    // Given : le panier refuse le gâteau (1000034), dont la fiche dit un stock
    fake.setBehavior({ refuseCart: [CAKES] })
    await openWithFragment(
      page,
      fake,
      agentCode,
      planOf([fresh('gateaux', 'Gâteaux', { needed: GRAMS })]),
    )

    // When : l'utilisateur choisit ce gâteau
    const card = page.getByRole('listitem').filter({ hasText: 'Pépites' })
    await card.getByRole('button', { name: 'Choisir' }).click()

    // Then : la fin dit pourquoi, le choix revient à Repas, le panier est vide
    await expect(
      page.getByText(
        "« Gâteaux C'est Nous Pépites » est enregistré, mais pas dans ton panier : Leclerc n’a pas voulu le mettre au panier, sans en donner la raison.",
      ),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Revenir à ma liste dans Repas' }).click()
    await returnsToRepas(page, fake)
    expect(fake.cart()).toEqual({})
    expect(await returnedResult(page, fake)).toMatchObject({
      lines: [{ ingredientSlug: 'gateaux', outcome: 'CHOSEN', product: { id: String(CAKES) } }],
    })
  })
})

test.describe('introuvable n’est pas indisponible', () => {
  test('un produit habituel que la recherche ne retrouve pas : « Je ne retrouve pas », recherche préremplie, case décochée, mémoire intacte', async ({
    page,
    fake,
    agentCode,
  }) => {
    // Given : un produit mémorisé que le faux site n'a pas du tout
    const gone = { ...product(CAKES, 1), label: 'Raviolis frais maison 400 g' }
    await openWithFragment(
      page,
      fake,
      agentCode,
      planOf([known('gnocchis', 'Gnocchis', [gone], { searchQuery: 'gnocchis' })]),
    )

    // When

    // Then
    await expect(
      page.getByText(
        'Je ne retrouve pas « Raviolis frais maison 400 g » : cherche-le ou choisis-en un autre.',
      ),
    ).toBeVisible()
    await expect(page.getByText('ne sont plus disponibles')).toHaveCount(0)
    await expect(page.getByLabel('Chercher autre chose')).toHaveValue('raviolis maison')
    await expect(page.getByLabel('Ne plus proposer Raviolis frais maison 400 g')).not.toBeChecked()
    // le libellé et ses formes d'abord (5 requêtes au plus), puis la recherche de l'article
    expect(searches(fake)).toEqual([
      'Raviolis frais maison 400 g',
      'raviolis frais maison',
      'raviolis maison',
      'gnocchis',
      'gnocchi',
    ])
    expectPoliteAgent(fake)
    await page.getByRole('button', { name: 'Pas cette fois' }).click()
    await returnsToRepas(page, fake)
    const result = await returnedResult(page, fake)
    expect(JSON.stringify(result)).not.toContain('rejected')
  })
})
