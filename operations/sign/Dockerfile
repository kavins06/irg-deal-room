# OpenSign, unmodified (AGPL-3.0, https://github.com/opensignlabs/opensign), with its database and our small caller.
FROM opensign/opensignserver@sha256:9ea5502a34abf73a1f592f16a6528fe5780ccfe0facbe6569cd60991276a7940 AS opensign
FROM mongo:8.0
COPY --from=opensign /usr/local/bin/node /usr/local/bin/node
COPY --from=opensign /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
COPY --from=opensign /usr/src/app /usr/src/app
COPY seal.mjs pdf.mjs /usr/src/seal/
RUN ln -s /usr/src/app/node_modules /usr/src/seal/node_modules && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
# Create the empty OpenSign schema once, so a cold start does not repeat its migrations.
RUN mkdir -p /srv/db && node /usr/src/seal/seal.mjs init
EXPOSE 8081
ENTRYPOINT []
CMD ["node","/usr/src/seal/seal.mjs"]
