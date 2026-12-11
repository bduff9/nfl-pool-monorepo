#!/bin/bash

cd ../../packages/db
npm install -g kysely-ctl@0.21.0
npm run db:migrate:prod
