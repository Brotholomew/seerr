describe('Interactive Search UI', () => {
  const movieId = 438631; // Dune (2021), not seeded in the test database
  const movieResponse = {
    id: movieId,
    title: 'Dune',
    originalTitle: 'Dune',
    overview: 'Test overview',
    releaseDate: '2021-10-22',
    posterPath: null,
    backdropPath: null,
    adult: false,
    genres: [],
    productionCompanies: [],
    productionCountries: [],
    spokenLanguages: [],
    credits: { cast: [], crew: [] },
    externalIds: {},
    mediaInfo: null,
  };

  const sessionTarget = {
    mediaType: 'movie',
    tmdbId: movieId,
    tvdbId: null,
    title: 'Dune',
    is4k: false,
    serverId: 0,
    serverName: 'Radarr',
    arrType: 'radarr',
    arrItemId: 42,
    createdByFlow: true,
    canRollback: true,
    rollbackBlockReason: null,
    requestedSeasons: null,
    seasons: null,
    hasFile: false,
  };

  it('keeps the Interactive Search picker open after a silent new request', () => {
    cy.loginAsAdmin();
    cy.intercept('GET', `/api/v1/movie/${movieId}`, { body: movieResponse }).as(
      'movie'
    );
    cy.visit(`/movie/${movieId}`);
    cy.get('[data-testid=media-title]').should('contain', 'Dune');

    // Simulate the post-request revalidation where the request button disappears.
    cy.intercept('GET', `/api/v1/movie/${movieId}`, (req) => {
      req.reply({
        body: {
          ...movieResponse,
          mediaInfo: {
            id: 1,
            tmdbId: movieId,
            mediaType: 'movie',
            status: 3,
            externalServiceId: 42,
            externalServiceSlug: String(movieId),
            serviceId: 0,
            requests: [],
          },
        },
      });
    }).as('movieAfterRequest');
    cy.intercept('POST', '/api/v1/interactiveSearch/request', {
      statusCode: 201,
      body: {
        sessionId: 'test-session',
        request: { id: 1 },
        target: sessionTarget,
      },
    }).as('createInteractiveRequest');
    cy.intercept(
      'GET',
      '/api/v1/interactiveSearch/session/test-session/releases*',
      {
        statusCode: 200,
        body: {
          sessionId: 'test-session',
          mediaType: 'movie',
          seasonNumber: null,
          fetchedAt: new Date().toISOString(),
          totalResults: 0,
          truncated: false,
          episodes: [],
          releases: [],
        },
      }
    ).as('releases');

    cy.contains('button', /^Request$/).click();
    cy.get('[data-testid=modal-title]').should('contain', 'Request Movie');
    cy.contains('button', 'Interactive Search').click();

    cy.wait('@createInteractiveRequest');
    cy.wait('@movieAfterRequest');
    cy.contains('[role=dialog]', 'Interactive Search').should('be.visible');
    cy.wait(500);
    cy.contains('[role=dialog]', 'Interactive Search').should('be.visible');
  });

  it('hides the detail-page Interactive Search button when the movie is not linked to ARR', () => {
    cy.loginAsAdmin();
    cy.intercept('GET', `/api/v1/movie/${movieId}`, { body: movieResponse }).as(
      'movie'
    );
    cy.visit(`/movie/${movieId}`);
    cy.get('[data-testid=media-title]').should('contain', 'Dune');
    cy.contains('button', 'Interactive Search').should('not.exist');
  });
});
