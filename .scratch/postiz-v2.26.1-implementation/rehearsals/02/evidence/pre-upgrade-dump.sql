--
-- PostgreSQL database dump
--

\restrict 3w2kh7daVlscIlc4E31UMW9pjEpGzXvCmf15XgayEXasSi7omwVLJCDGDU56Z3F

-- Dumped from database version 17.12
-- Dumped by pg_dump version 17.12

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: APPROVED_SUBMIT_FOR_ORDER; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."APPROVED_SUBMIT_FOR_ORDER" AS ENUM (
    'NO',
    'WAITING_CONFIRMATION',
    'YES'
);


--
-- Name: AnnouncementColor; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AnnouncementColor" AS ENUM (
    'INFO',
    'WARNING',
    'ERROR'
);


--
-- Name: CreationMethod; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CreationMethod" AS ENUM (
    'UNKNOWN',
    'WEB',
    'MCP',
    'API',
    'AUTOPOST',
    'CLI'
);


--
-- Name: From; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."From" AS ENUM (
    'BUYER',
    'SELLER'
);


--
-- Name: OrderStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OrderStatus" AS ENUM (
    'PENDING',
    'ACCEPTED',
    'CANCELED',
    'COMPLETED'
);


--
-- Name: Period; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."Period" AS ENUM (
    'MONTHLY',
    'YEARLY'
);


--
-- Name: Provider; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."Provider" AS ENUM (
    'LOCAL',
    'GITHUB',
    'GOOGLE',
    'APPLE',
    'FARCASTER',
    'WALLET',
    'GENERIC'
);


--
-- Name: Role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."Role" AS ENUM (
    'SUPERADMIN',
    'ADMIN',
    'USER'
);


--
-- Name: ShortLinkPreference; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ShortLinkPreference" AS ENUM (
    'ASK',
    'YES',
    'NO'
);


--
-- Name: State; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."State" AS ENUM (
    'QUEUE',
    'PUBLISHED',
    'ERROR',
    'DRAFT'
);


--
-- Name: SubscriptionTier; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SubscriptionTier" AS ENUM (
    'STANDARD',
    'PRO',
    'TEAM',
    'ULTIMATE'
);


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: AcceptedOrganizationInvite; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AcceptedOrganizationInvite" (
    "userId" text NOT NULL,
    "inviteId" text NOT NULL,
    "organizationId" text
);


--
-- Name: Announcement; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Announcement" (
    id text NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    color public."AnnouncementColor" DEFAULT 'INFO'::public."AnnouncementColor" NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: AutoPost; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AutoPost" (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    title text NOT NULL,
    content text,
    "onSlot" boolean NOT NULL,
    "syncLast" boolean NOT NULL,
    url text NOT NULL,
    "lastUrl" text NOT NULL,
    active boolean NOT NULL,
    "addPicture" boolean NOT NULL,
    "generateContent" boolean NOT NULL,
    integrations text NOT NULL,
    "deletedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: BrowserPostOccurrence; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BrowserPostOccurrence" (
    timing jsonb,
    "workflowId" text NOT NULL,
    "postId" text NOT NULL,
    "dueAt" timestamp(3) without time zone NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "settledAt" timestamp(3) without time zone,
    "nextWorkflowId" text,
    "resultDeadlineAt" timestamp(3) without time zone,
    "revocationPending" boolean DEFAULT false NOT NULL,
    "reviewRequiredAt" timestamp(3) without time zone,
    "reviewReason" text,
    "reviewEmailPending" text,
    "reviewerId" text,
    "reviewedAt" timestamp(3) without time zone,
    reason text,
    "releaseId" text,
    url text,
    note text
);


--
-- Name: BrowserProfileBinding; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BrowserProfileBinding" (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    provider text NOT NULL,
    "profileId" text NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL
);


--
-- Name: BrowserPublicationDelivery; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BrowserPublicationDelivery" (
    "workflowId" text NOT NULL,
    "organizationId" text NOT NULL,
    payload jsonb NOT NULL
);


--
-- Name: BrowserPublishingMerchant; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BrowserPublishingMerchant" (
    "organizationId" text NOT NULL,
    "merchantId" text NOT NULL,
    enabled boolean DEFAULT false NOT NULL
);


--
-- Name: Clipping; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Clipping" (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    url text NOT NULL,
    status text DEFAULT 'analysing'::text NOT NULL,
    error text,
    title text,
    thumbnail text,
    duration integer,
    "maxClips" integer DEFAULT 5 NOT NULL,
    fit text DEFAULT 'blur'::text NOT NULL,
    integrations text NOT NULL,
    "creditsId" text,
    "deletedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ClippingClip; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ClippingClip" (
    id text NOT NULL,
    "clippingId" text NOT NULL,
    title text NOT NULL,
    content text NOT NULL,
    start double precision NOT NULL,
    "end" double precision NOT NULL,
    "trimStart" integer,
    status text DEFAULT 'pending'::text NOT NULL,
    error text,
    "mediaId" text,
    path text,
    thumbnail text,
    "draftedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: Comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Comments" (
    id text NOT NULL,
    content text NOT NULL,
    "organizationId" text NOT NULL,
    "postId" text NOT NULL,
    "userId" text,
    "displayName" text,
    "parentId" text,
    "anchorStart" integer,
    "anchorEnd" integer,
    "anchorQuote" text,
    "resolvedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone
);


--
-- Name: Credits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Credits" (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    credits integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    type text DEFAULT 'ai_images'::text NOT NULL
);


--
-- Name: Customer; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Customer" (
    id text NOT NULL,
    name text NOT NULL,
    "orgId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone
);


--
-- Name: Errors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Errors" (
    id text NOT NULL,
    message text NOT NULL,
    platform text NOT NULL,
    "organizationId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "postId" text NOT NULL,
    body text DEFAULT '{}'::text NOT NULL
);


--
-- Name: ExisingPlugData; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ExisingPlugData" (
    id text NOT NULL,
    "integrationId" text NOT NULL,
    "methodName" text NOT NULL,
    value text NOT NULL
);


--
-- Name: GitHub; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."GitHub" (
    id text NOT NULL,
    login text,
    name text,
    token text NOT NULL,
    "jobId" text,
    "organizationId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: Integration; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Integration" (
    id text NOT NULL,
    "internalId" text NOT NULL,
    "organizationId" text NOT NULL,
    name text NOT NULL,
    "customName" text,
    picture text,
    "browserBindingId" text,
    "providerIdentifier" text NOT NULL,
    type text NOT NULL,
    token text NOT NULL,
    disabled boolean DEFAULT false NOT NULL,
    "tokenExpiration" timestamp(3) without time zone,
    "refreshToken" text,
    profile text,
    "deletedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone,
    "inBetweenSteps" boolean DEFAULT false NOT NULL,
    "refreshNeeded" boolean DEFAULT false NOT NULL,
    "postingTimes" text DEFAULT '[{"time":120}, {"time":400}, {"time":700}]'::text NOT NULL,
    "customInstanceDetails" text,
    "customerId" text,
    "rootInternalId" text,
    "additionalSettings" text DEFAULT '[]'::text
);


--
-- Name: IntegrationsWebhooks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."IntegrationsWebhooks" (
    "integrationId" text NOT NULL,
    "webhookId" text NOT NULL
);


--
-- Name: ItemUser; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ItemUser" (
    id text NOT NULL,
    "userId" text NOT NULL,
    key text NOT NULL
);


--
-- Name: Media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Media" (
    id text NOT NULL,
    name text NOT NULL,
    "originalName" text,
    path text NOT NULL,
    "organizationId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone,
    "fileSize" integer DEFAULT 0 NOT NULL,
    type text DEFAULT 'image'::text NOT NULL,
    thumbnail text,
    alt text,
    "thumbnailTimestamp" integer,
    status text DEFAULT 'ready'::text NOT NULL,
    "processingError" text
);


--
-- Name: Mentions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Mentions" (
    name text NOT NULL,
    username text NOT NULL,
    platform text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    image text NOT NULL
);


--
-- Name: Messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Messages" (
    id text NOT NULL,
    "from" public."From" NOT NULL,
    content text,
    "groupId" text NOT NULL,
    special text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone
);


--
-- Name: MessagesGroup; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."MessagesGroup" (
    id text NOT NULL,
    "buyerOrganizationId" text NOT NULL,
    "buyerId" text NOT NULL,
    "sellerId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: Notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Notifications" (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    content text NOT NULL,
    link text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone
);


--
-- Name: OAuthApp; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OAuthApp" (
    id text NOT NULL,
    "organizationId" text,
    name text NOT NULL,
    description text,
    "pictureId" text,
    "redirectUrl" text NOT NULL,
    "redirectUris" text,
    "clientId" text NOT NULL,
    "clientSecret" text,
    dynamic boolean DEFAULT false NOT NULL,
    "tokenEndpointAuthMethod" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone
);


--
-- Name: OAuthAuthorization; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OAuthAuthorization" (
    id text NOT NULL,
    "oauthAppId" text NOT NULL,
    "userId" text NOT NULL,
    "organizationId" text NOT NULL,
    "accessToken" text,
    "authorizationCode" text,
    "codeExpiresAt" timestamp(3) without time zone,
    "codeChallenge" text,
    "codeChallengeMethod" text,
    "redirectUri" text,
    "revokedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: OAuthSelfHostedAuthorization; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OAuthSelfHostedAuthorization" (
    id text NOT NULL,
    "oauthAppId" text NOT NULL,
    "mcpUrl" text NOT NULL,
    "apiKey" text NOT NULL,
    email text,
    "accessToken" text,
    "authorizationCode" text,
    "codeExpiresAt" timestamp(3) without time zone,
    "codeChallenge" text,
    "codeChallengeMethod" text,
    "redirectUri" text,
    "revokedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: OrderItems; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OrderItems" (
    id text NOT NULL,
    "orderId" text NOT NULL,
    "integrationId" text NOT NULL,
    quantity integer NOT NULL,
    price integer NOT NULL
);


--
-- Name: Orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Orders" (
    id text NOT NULL,
    "buyerId" text NOT NULL,
    "sellerId" text NOT NULL,
    status public."OrderStatus" NOT NULL,
    "messageGroupId" text NOT NULL,
    "captureId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: Organization; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Organization" (
    id text NOT NULL,
    name text NOT NULL,
    description text,
    "apiKey" text,
    "paymentId" text,
    "streakSince" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone,
    "allowTrial" boolean DEFAULT false NOT NULL,
    "isTrailing" boolean DEFAULT false NOT NULL,
    shortlink public."ShortLinkPreference" DEFAULT 'ASK'::public."ShortLinkPreference" NOT NULL
);


--
-- Name: PayoutProblems; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PayoutProblems" (
    id text NOT NULL,
    status text NOT NULL,
    "orderId" text NOT NULL,
    "userId" text NOT NULL,
    "postId" text,
    amount integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: Plugs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Plugs" (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    "plugFunction" text NOT NULL,
    data text NOT NULL,
    "integrationId" text NOT NULL,
    activated boolean DEFAULT true NOT NULL
);


--
-- Name: PopularPosts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PopularPosts" (
    id text NOT NULL,
    category text NOT NULL,
    topic text NOT NULL,
    content text NOT NULL,
    hook text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: Post; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Post" (
    "browserDraftEditor" text,
    "browserWorkflowId" text,
    "browserDueAt" timestamp(3) without time zone,
    "browserClaimDeadlineAt" timestamp(3) without time zone,
    "browserImmediate" boolean DEFAULT false NOT NULL,
    "browserLocked" boolean DEFAULT false NOT NULL,
    id text NOT NULL,
    state public."State" DEFAULT 'QUEUE'::public."State" NOT NULL,
    "publishDate" timestamp(3) without time zone NOT NULL,
    "organizationId" text NOT NULL,
    "integrationId" text NOT NULL,
    content text NOT NULL,
    delay integer DEFAULT 0 NOT NULL,
    "group" text NOT NULL,
    "batchId" text,
    title text,
    description text,
    "parentPostId" text,
    "releaseId" text,
    "releaseURL" text,
    settings text,
    image text,
    "submittedForOrderId" text,
    "submittedForOrganizationId" text,
    "approvedSubmitForOrder" public."APPROVED_SUBMIT_FOR_ORDER" DEFAULT 'NO'::public."APPROVED_SUBMIT_FOR_ORDER" NOT NULL,
    "creationMethod" public."CreationMethod" DEFAULT 'UNKNOWN'::public."CreationMethod" NOT NULL,
    "lastMessageId" text,
    "intervalInDays" integer,
    error text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone
);


--
-- Name: Sets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Sets" (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    name text NOT NULL,
    content text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: Signatures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Signatures" (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    content text NOT NULL,
    "autoAdd" boolean NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone
);


--
-- Name: SocialMediaAgency; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SocialMediaAgency" (
    id text NOT NULL,
    "userId" text NOT NULL,
    name text NOT NULL,
    "logoId" text,
    website text,
    slug text,
    facebook text,
    instagram text,
    twitter text,
    "linkedIn" text,
    youtube text,
    tiktok text,
    "otherSocialMedia" text,
    "shortDescription" text NOT NULL,
    description text NOT NULL,
    approved boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone
);


--
-- Name: SocialMediaAgencyNiche; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SocialMediaAgencyNiche" (
    "agencyId" text NOT NULL,
    niche text NOT NULL
);


--
-- Name: Star; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Star" (
    id text NOT NULL,
    stars integer NOT NULL,
    "totalStars" integer NOT NULL,
    forks integer NOT NULL,
    "totalForks" integer NOT NULL,
    login text NOT NULL,
    date date DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: Subscription; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Subscription" (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    "subscriptionTier" public."SubscriptionTier" NOT NULL,
    provider text DEFAULT 'stripe'::text NOT NULL,
    identifier text,
    "cancelAt" timestamp(3) without time zone,
    period public."Period" NOT NULL,
    "totalChannels" integer NOT NULL,
    "isLifetime" boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone
);


--
-- Name: Tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Tags" (
    id text NOT NULL,
    name text NOT NULL,
    color text NOT NULL,
    "orgId" text NOT NULL,
    "deletedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TagsPosts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TagsPosts" (
    "postId" text NOT NULL,
    "tagId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ThirdParty; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ThirdParty" (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    identifier text NOT NULL,
    name text NOT NULL,
    "internalId" text NOT NULL,
    "apiKey" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone
);


--
-- Name: Trending; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Trending" (
    id text NOT NULL,
    "trendingList" text NOT NULL,
    language text,
    hash text NOT NULL,
    date timestamp(3) without time zone NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TrendingLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrendingLog" (
    id text NOT NULL,
    language text,
    date timestamp(3) without time zone NOT NULL
);


--
-- Name: UsedCodes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UsedCodes" (
    id text NOT NULL,
    code text NOT NULL,
    "orgId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: User; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."User" (
    id text NOT NULL,
    email text NOT NULL,
    password text,
    "providerName" public."Provider" NOT NULL,
    name text,
    "lastName" text,
    "isSuperAdmin" boolean DEFAULT false NOT NULL,
    bio text,
    audience integer DEFAULT 0 NOT NULL,
    "pictureId" text,
    "providerId" text,
    timezone integer NOT NULL,
    "timezoneName" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "lastReadNotifications" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "inviteId" text,
    activated boolean DEFAULT true NOT NULL,
    account text,
    "connectedAccount" boolean DEFAULT false NOT NULL,
    "lastOnline" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    ip text,
    agent text,
    "deletedAt" timestamp(3) without time zone,
    "sendSuccessEmails" boolean DEFAULT true NOT NULL,
    "sendFailureEmails" boolean DEFAULT true NOT NULL,
    "sendStreakEmails" boolean DEFAULT true NOT NULL
);


--
-- Name: UserOrganization; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UserOrganization" (
    id text NOT NULL,
    "userId" text NOT NULL,
    "organizationId" text NOT NULL,
    disabled boolean DEFAULT false NOT NULL,
    role public."Role" DEFAULT 'USER'::public."Role" NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: Webhooks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Webhooks" (
    id text NOT NULL,
    name text NOT NULL,
    "organizationId" text NOT NULL,
    url text NOT NULL,
    "deletedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: mastra_agent_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_agent_versions (
    id text NOT NULL,
    "agentId" text NOT NULL,
    "versionNumber" integer NOT NULL,
    name text NOT NULL,
    description text,
    instructions text NOT NULL,
    model jsonb NOT NULL,
    tools jsonb,
    "defaultOptions" jsonb,
    workflows jsonb,
    agents jsonb,
    "integrationTools" jsonb,
    "inputProcessors" jsonb,
    "outputProcessors" jsonb,
    memory jsonb,
    scorers jsonb,
    "mcpClients" jsonb,
    "requestContextSchema" jsonb,
    workspace jsonb,
    skills jsonb,
    "skillsFormat" text,
    "changedFields" jsonb,
    "changeMessage" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    durable jsonb,
    browser jsonb,
    "toolProviders" jsonb
);


--
-- Name: mastra_agents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_agents (
    id text NOT NULL,
    status text NOT NULL,
    "activeVersionId" text,
    "authorId" text,
    metadata jsonb,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    visibility text,
    "favoriteCount" integer
);


--
-- Name: mastra_ai_spans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_ai_spans (
    "traceId" text NOT NULL,
    "spanId" text NOT NULL,
    "parentSpanId" text,
    name text NOT NULL,
    scope jsonb,
    "spanType" text NOT NULL,
    attributes jsonb,
    metadata jsonb,
    links jsonb,
    input jsonb,
    output jsonb,
    error jsonb,
    "startedAt" timestamp(6) without time zone NOT NULL,
    "endedAt" timestamp(6) without time zone,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone,
    "isEvent" boolean NOT NULL,
    "startedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "endedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "entityType" text,
    "entityId" text,
    "entityName" text,
    "parentEntityType" text,
    "parentEntityId" text,
    "parentEntityName" text,
    "rootEntityType" text,
    "rootEntityId" text,
    "rootEntityName" text,
    "userId" text,
    "organizationId" text,
    "resourceId" text,
    "runId" text,
    "sessionId" text,
    "threadId" text,
    "requestId" text,
    environment text,
    "serviceName" text,
    "experimentId" text,
    source text,
    tags jsonb,
    "requestContext" jsonb,
    "entityVersionId" text,
    "parentEntityVersionId" text,
    "rootEntityVersionId" text
);


--
-- Name: mastra_background_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_background_tasks (
    id text NOT NULL,
    tool_call_id text NOT NULL,
    tool_name text NOT NULL,
    agent_id text NOT NULL,
    run_id text NOT NULL,
    thread_id text,
    resource_id text,
    status text NOT NULL,
    args jsonb NOT NULL,
    result jsonb,
    error jsonb,
    suspend_payload jsonb,
    retry_count integer NOT NULL,
    max_retries integer NOT NULL,
    timeout_ms integer NOT NULL,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "startedAt" timestamp(6) without time zone,
    "suspendedAt" timestamp(6) without time zone,
    "completedAt" timestamp(6) without time zone,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "startedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "suspendedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "completedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_channel_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_channel_config (
    platform text NOT NULL,
    data jsonb NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_channel_installations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_channel_installations (
    id text NOT NULL,
    platform text NOT NULL,
    "agentId" text NOT NULL,
    status text NOT NULL,
    "webhookId" text,
    data jsonb NOT NULL,
    "configHash" text,
    error text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_dataset_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_dataset_items (
    id text NOT NULL,
    "datasetId" text NOT NULL,
    "datasetVersion" integer NOT NULL,
    "validTo" integer,
    "isDeleted" boolean NOT NULL,
    input jsonb NOT NULL,
    "groundTruth" jsonb,
    "requestContext" jsonb,
    metadata jsonb,
    source jsonb,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "expectedTrajectory" jsonb,
    "organizationId" text,
    "projectId" text,
    "toolMocks" jsonb,
    "unmockedToolPolicy" text,
    "scorerIds" jsonb,
    "externalId" text
);


--
-- Name: mastra_dataset_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_dataset_versions (
    id text NOT NULL,
    "datasetId" text NOT NULL,
    version integer NOT NULL,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_datasets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_datasets (
    id text NOT NULL,
    name text NOT NULL,
    description text,
    metadata jsonb,
    "inputSchema" jsonb,
    "groundTruthSchema" jsonb,
    "requestContextSchema" jsonb,
    tags jsonb,
    "targetType" text,
    "targetIds" jsonb,
    "scorerIds" jsonb,
    version integer NOT NULL,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "organizationId" text,
    "projectId" text,
    "candidateKey" text,
    "candidateId" text
);


--
-- Name: mastra_evals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_evals (
    input text NOT NULL,
    output text NOT NULL,
    result jsonb NOT NULL,
    agent_name text NOT NULL,
    metric_name text NOT NULL,
    instructions text NOT NULL,
    test_info jsonb,
    global_run_id text NOT NULL,
    run_id text NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    "createdAt" timestamp(6) without time zone,
    "created_atZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_experiment_results; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_experiment_results (
    id text NOT NULL,
    "experimentId" text NOT NULL,
    "itemId" text NOT NULL,
    "itemDatasetVersion" integer,
    input jsonb NOT NULL,
    output jsonb,
    "groundTruth" jsonb,
    error jsonb,
    "startedAt" timestamp(6) without time zone NOT NULL,
    "completedAt" timestamp(6) without time zone NOT NULL,
    "retryCount" integer NOT NULL,
    "traceId" text,
    status text,
    tags jsonb,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "startedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "completedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    comment text,
    "toolMockReport" jsonb,
    metadata jsonb,
    "organizationId" text,
    "projectId" text,
    attempt integer
);


--
-- Name: mastra_experiments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_experiments (
    id text NOT NULL,
    name text,
    description text,
    metadata jsonb,
    "datasetId" text,
    "datasetVersion" integer,
    "targetType" text NOT NULL,
    "targetId" text NOT NULL,
    status text NOT NULL,
    "totalItems" integer NOT NULL,
    "succeededCount" integer NOT NULL,
    "failedCount" integer NOT NULL,
    "skippedCount" integer NOT NULL,
    "startedAt" timestamp(6) without time zone,
    "completedAt" timestamp(6) without time zone,
    "agentVersion" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "startedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "completedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "organizationId" text,
    "projectId" text,
    provenance jsonb,
    "runnerAttestation" jsonb,
    "experimentSetId" text,
    "comparisonId" text,
    "variantId" text,
    "trialIndex" integer,
    "scorerIds" jsonb
);


--
-- Name: mastra_favorites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_favorites (
    "userId" text NOT NULL,
    "entityType" text NOT NULL,
    "entityId" text NOT NULL,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_knowledge_activity; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_knowledge_activity (
    id text NOT NULL,
    action text NOT NULL,
    "recordType" text NOT NULL,
    "recordId" text NOT NULL,
    scope jsonb NOT NULL,
    "scopeKey" text NOT NULL,
    "sourceThreadId" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_knowledge_cursors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_knowledge_cursors (
    "sourceThreadId" text NOT NULL,
    agent text NOT NULL,
    "lastKnowledgeId" text NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_knowledge_mentions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_knowledge_mentions (
    "sourceType" text NOT NULL,
    "sourceId" text NOT NULL,
    "recordId" text NOT NULL
);


--
-- Name: mastra_knowledge_nodes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_knowledge_nodes (
    id text NOT NULL,
    type text NOT NULL,
    name text NOT NULL,
    "canonicalName" text NOT NULL,
    kind text,
    content text,
    description text,
    scope jsonb NOT NULL,
    "scopeKey" text NOT NULL,
    version integer NOT NULL,
    "mergedInto" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_knowledge_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_knowledge_records (
    id text NOT NULL,
    node text NOT NULL,
    text text NOT NULL,
    scope jsonb NOT NULL,
    "scopeKey" text NOT NULL,
    "sourceThreadId" text NOT NULL,
    "capturedAt" timestamp(6) without time zone NOT NULL,
    "when" timestamp(6) without time zone,
    "maxScope" text,
    metadata jsonb,
    "deletedAt" timestamp(6) without time zone,
    "deletedBy" text,
    "capturedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "whenZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "deletedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_knowledge_semantic_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_knowledge_semantic_outbox (
    id text NOT NULL,
    "idempotencyKey" text NOT NULL,
    "documentId" text NOT NULL,
    "documentType" text NOT NULL,
    operation text NOT NULL,
    scope jsonb NOT NULL,
    "scopeKey" text NOT NULL,
    status text NOT NULL,
    attempts integer NOT NULL,
    "availableAt" timestamp(6) without time zone NOT NULL,
    "claimedAt" timestamp(6) without time zone,
    "claimedBy" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "completedAt" timestamp(6) without time zone,
    "availableAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "claimedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "completedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_mcp_client_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_mcp_client_versions (
    id text NOT NULL,
    "mcpClientId" text NOT NULL,
    "versionNumber" integer NOT NULL,
    name text NOT NULL,
    description text,
    servers jsonb NOT NULL,
    "changedFields" jsonb,
    "changeMessage" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_mcp_clients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_mcp_clients (
    id text NOT NULL,
    status text NOT NULL,
    "activeVersionId" text,
    "authorId" text,
    metadata jsonb,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_mcp_server_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_mcp_server_versions (
    id text NOT NULL,
    "mcpServerId" text NOT NULL,
    "versionNumber" integer NOT NULL,
    name text NOT NULL,
    version text NOT NULL,
    description text,
    instructions text,
    repository jsonb,
    "releaseDate" text,
    "isLatest" boolean,
    "packageCanonical" text,
    tools jsonb,
    agents jsonb,
    workflows jsonb,
    "changedFields" jsonb,
    "changeMessage" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_mcp_servers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_mcp_servers (
    id text NOT NULL,
    status text NOT NULL,
    "activeVersionId" text,
    "authorId" text,
    metadata jsonb,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_messages (
    id text NOT NULL,
    thread_id text NOT NULL,
    content text NOT NULL,
    role text NOT NULL,
    type text NOT NULL,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "resourceId" text,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_notifications (
    id text NOT NULL,
    "threadId" text NOT NULL,
    source text NOT NULL,
    kind text NOT NULL,
    priority text NOT NULL,
    status text NOT NULL,
    summary text NOT NULL,
    payload jsonb,
    "resourceId" text,
    "agentId" text,
    "sourceId" text,
    "dedupeKey" text,
    "coalesceKey" text,
    "coalescedCount" integer NOT NULL,
    attributes jsonb,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "deliveredAt" timestamp(6) without time zone,
    "seenAt" timestamp(6) without time zone,
    "dismissedAt" timestamp(6) without time zone,
    "archivedAt" timestamp(6) without time zone,
    "discardedAt" timestamp(6) without time zone,
    "deliverAt" timestamp(6) without time zone,
    "summaryAt" timestamp(6) without time zone,
    "deliveryReason" text,
    "deliveryAttempts" integer NOT NULL,
    "lastDeliveryAttemptAt" timestamp(6) without time zone,
    "lastDeliveryError" text,
    "deliveredSignalId" text,
    "summarySignalId" text,
    metadata jsonb,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "deliveredAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "seenAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "dismissedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "archivedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "discardedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "deliverAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "summaryAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "lastDeliveryAttemptAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_observational_memory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_observational_memory (
    id text NOT NULL,
    "lookupKey" text NOT NULL,
    scope text NOT NULL,
    "resourceId" text,
    "threadId" text,
    "activeObservations" text NOT NULL,
    "activeObservationsPendingUpdate" text,
    "originType" text NOT NULL,
    config text NOT NULL,
    "generationCount" integer NOT NULL,
    "lastObservedAt" timestamp(6) without time zone,
    "lastReflectionAt" timestamp(6) without time zone,
    "pendingMessageTokens" integer NOT NULL,
    "totalTokensObserved" integer NOT NULL,
    "observationTokenCount" integer NOT NULL,
    "isObserving" boolean NOT NULL,
    "isReflecting" boolean NOT NULL,
    "observedMessageIds" jsonb,
    "observedTimezone" text,
    "bufferedObservations" text,
    "bufferedObservationTokens" integer,
    "bufferedMessageIds" jsonb,
    "bufferedReflection" text,
    "bufferedReflectionTokens" integer,
    "bufferedReflectionInputTokens" integer,
    "reflectedObservationLineCount" integer,
    "bufferedObservationChunks" jsonb,
    "isBufferingObservation" boolean NOT NULL,
    "isBufferingReflection" boolean NOT NULL,
    "lastBufferedAtTokens" integer NOT NULL,
    "lastBufferedAtTime" timestamp(6) without time zone,
    metadata jsonb,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "lastObservedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "lastReflectionAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "lastBufferedAtTimeZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_prompt_block_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_prompt_block_versions (
    id text NOT NULL,
    "blockId" text NOT NULL,
    "versionNumber" integer NOT NULL,
    name text NOT NULL,
    description text,
    content text NOT NULL,
    rules jsonb,
    "requestContextSchema" jsonb,
    "changedFields" jsonb,
    "changeMessage" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_prompt_blocks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_prompt_blocks (
    id text NOT NULL,
    status text NOT NULL,
    "activeVersionId" text,
    "authorId" text,
    metadata jsonb,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_resources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_resources (
    id text NOT NULL,
    "workingMemory" text,
    metadata jsonb,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_schedule_triggers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_schedule_triggers (
    id text NOT NULL,
    schedule_id text NOT NULL,
    run_id text,
    scheduled_fire_at bigint NOT NULL,
    actual_fire_at bigint NOT NULL,
    outcome text NOT NULL,
    error text,
    trigger_kind text NOT NULL,
    parent_trigger_id text,
    metadata jsonb
);


--
-- Name: mastra_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_schedules (
    id text NOT NULL,
    target jsonb NOT NULL,
    cron text NOT NULL,
    timezone text,
    status text NOT NULL,
    next_fire_at bigint NOT NULL,
    last_fire_at bigint,
    last_run_id text,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    metadata jsonb,
    owner_type text,
    owner_id text
);


--
-- Name: mastra_scorer_definition_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_scorer_definition_versions (
    id text NOT NULL,
    "scorerDefinitionId" text NOT NULL,
    "versionNumber" integer NOT NULL,
    name text NOT NULL,
    description text,
    type text NOT NULL,
    model jsonb,
    instructions text,
    "scoreRange" jsonb,
    "presetConfig" jsonb,
    "defaultSampling" jsonb,
    "changedFields" jsonb,
    "changeMessage" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_scorer_definitions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_scorer_definitions (
    id text NOT NULL,
    status text NOT NULL,
    "activeVersionId" text,
    "authorId" text,
    metadata jsonb,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "organizationId" text,
    "projectId" text
);


--
-- Name: mastra_scorers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_scorers (
    id text NOT NULL,
    "scorerId" text NOT NULL,
    "traceId" text,
    "runId" text NOT NULL,
    scorer jsonb NOT NULL,
    "preprocessStepResult" jsonb,
    "extractStepResult" jsonb,
    "analyzeStepResult" jsonb,
    score double precision NOT NULL,
    reason text,
    metadata jsonb,
    "preprocessPrompt" text,
    "extractPrompt" text,
    "generateScorePrompt" text,
    "generateReasonPrompt" text,
    "analyzePrompt" text,
    "reasonPrompt" text,
    input jsonb NOT NULL,
    output jsonb NOT NULL,
    "additionalContext" jsonb,
    "runtimeContext" jsonb,
    "entityType" text,
    entity jsonb,
    "entityId" text,
    source text NOT NULL,
    "resourceId" text,
    "threadId" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "spanId" text,
    "requestContext" jsonb,
    "organizationId" text,
    "projectId" text,
    "batchId" text,
    "datasetId" text,
    "datasetItemId" text
);


--
-- Name: mastra_skill_blobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_skill_blobs (
    hash text NOT NULL,
    content text NOT NULL,
    size integer NOT NULL,
    "mimeType" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_skill_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_skill_versions (
    id text NOT NULL,
    "skillId" text NOT NULL,
    "versionNumber" integer NOT NULL,
    name text NOT NULL,
    description text NOT NULL,
    instructions text NOT NULL,
    license text,
    compatibility jsonb,
    source jsonb,
    "references" jsonb,
    scripts jsonb,
    assets jsonb,
    metadata jsonb,
    tree jsonb,
    "changedFields" jsonb,
    "changeMessage" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    files jsonb
);


--
-- Name: mastra_skills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_skills (
    id text NOT NULL,
    status text NOT NULL,
    "activeVersionId" text,
    "authorId" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    visibility text,
    "favoriteCount" integer
);


--
-- Name: mastra_thread_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_thread_state (
    "threadId" text NOT NULL,
    type text NOT NULL,
    value jsonb NOT NULL,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_threads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_threads (
    id text NOT NULL,
    "resourceId" text NOT NULL,
    title text NOT NULL,
    metadata text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_tool_provider_connections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_tool_provider_connections (
    "authorId" text NOT NULL,
    "providerId" text NOT NULL,
    "connectionId" text NOT NULL,
    toolkit text NOT NULL,
    label text,
    scope text NOT NULL,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_traces; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_traces (
    id text NOT NULL,
    "parentSpanId" text,
    name text NOT NULL,
    "traceId" text NOT NULL,
    scope text NOT NULL,
    kind integer NOT NULL,
    attributes jsonb,
    status jsonb,
    events jsonb,
    links jsonb,
    other text,
    "startTime" bigint NOT NULL,
    "endTime" bigint NOT NULL,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_workflow_definitions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_workflow_definitions (
    id text NOT NULL,
    description text,
    metadata jsonb,
    "inputSchema" jsonb NOT NULL,
    "outputSchema" jsonb NOT NULL,
    "stateSchema" jsonb,
    "requestContextSchema" jsonb,
    graph jsonb NOT NULL,
    schedule jsonb,
    status text NOT NULL,
    source text NOT NULL,
    "authorId" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_workflow_snapshot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_workflow_snapshot (
    workflow_name text NOT NULL,
    run_id text NOT NULL,
    "resourceId" text,
    snapshot text NOT NULL,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_workspace_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_workspace_versions (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    "versionNumber" integer NOT NULL,
    name text NOT NULL,
    description text,
    filesystem jsonb,
    sandbox jsonb,
    mounts jsonb,
    search jsonb,
    skills jsonb,
    tools jsonb,
    "autoSync" boolean,
    "operationTimeout" integer,
    "changedFields" jsonb,
    "changeMessage" text,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: mastra_workspaces; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mastra_workspaces (
    id text NOT NULL,
    status text NOT NULL,
    "activeVersionId" text,
    "authorId" text,
    metadata jsonb,
    "createdAt" timestamp(6) without time zone NOT NULL,
    "updatedAt" timestamp(6) without time zone NOT NULL,
    "createdAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP,
    "updatedAtZ" timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Data for Name: AcceptedOrganizationInvite; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."AcceptedOrganizationInvite" ("userId", "inviteId", "organizationId") FROM stdin;
\.


--
-- Data for Name: Announcement; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Announcement" (id, title, description, color, "createdAt") FROM stdin;
\.


--
-- Data for Name: AutoPost; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."AutoPost" (id, "organizationId", title, content, "onSlot", "syncLast", url, "lastUrl", active, "addPicture", "generateContent", integrations, "deletedAt", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: BrowserPostOccurrence; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."BrowserPostOccurrence" (timing, "workflowId", "postId", "dueAt", status, "startedAt", "settledAt", "nextWorkflowId", "resultDeadlineAt", "revocationPending", "reviewRequiredAt", "reviewReason", "reviewEmailPending", "reviewerId", "reviewedAt", reason, "releaseId", url, note) FROM stdin;
{"uploadAt": "2026-12-04T06:50:00.000Z", "prepareAt": "2026-12-04T06:30:00.000Z", "queryRounds": 90, "querySeconds": 120, "publishSeconds": 1800, "heartbeatSeconds": 180, "queryWaitSeconds": 20}	post_aaaaaaaa-1111-4111-8111-000000000008	ffffffff-0000-4000-8000-000000000008	2026-12-04 07:00:00	pending	\N	\N	\N	\N	f	\N	\N	\N	\N	\N	\N	\N	\N	pre-downloaded before upload lock
{"uploadAt": "2026-12-04T06:00:00.000Z", "prepareAt": "2026-12-04T05:40:00.000Z", "queryRounds": 90, "querySeconds": 120, "publishSeconds": 1800, "heartbeatSeconds": 180, "queryWaitSeconds": 20}	post_aaaaaaaa-1111-4111-8111-000000000009	ffffffff-0000-4000-8000-000000000009	2026-12-04 06:10:00	publishing	2026-12-04 06:00:15	\N	\N	2026-12-04 06:40:00	f	\N	\N	\N	\N	\N	\N	\N	\N	handed off to desktop runner
{"uploadAt": "2026-12-04T05:30:00.000Z", "prepareAt": null, "queryRounds": 90, "querySeconds": 120, "publishSeconds": 1800, "heartbeatSeconds": 180, "queryWaitSeconds": 20}	post_aaaaaaaa-1111-4111-8111-000000000010	ffffffff-0000-4000-8000-000000000010	2026-12-04 05:30:00	unknown	2026-12-04 05:20:10	\N	\N	2026-12-04 06:10:00	t	\N	\N	\N	\N	\N	awaiting platform receipt after handoff	\N	\N	\N
{"uploadAt": "2026-03-01T08:00:00.000Z", "prepareAt": null, "queryRounds": 90, "querySeconds": 120, "publishSeconds": 1800, "heartbeatSeconds": 180, "queryWaitSeconds": 20}	post_aaaaaaaa-1111-4111-8111-000000000011	ffffffff-0000-4000-8000-000000000011	2026-03-01 08:00:00	needs_review	2026-03-01 08:00:12	\N	\N	2026-03-01 08:30:00	t	2026-03-01 08:35:00	Result confirmation overdue; review required	merchant-1001@sso.merchant	\N	\N	Result confirmation overdue; review required	\N	\N	\N
{"uploadAt": "2026-02-18T12:00:00.000Z", "prepareAt": null, "queryRounds": 90, "querySeconds": 120, "publishSeconds": 1800, "heartbeatSeconds": 180, "queryWaitSeconds": 20}	post_aaaaaaaa-1111-4111-8111-000000000012	ffffffff-0000-4000-8000-000000000012	2026-02-18 12:00:00	published	2026-02-18 12:00:05	2026-02-18 12:02:00	\N	2026-02-18 12:30:00	f	\N	\N	\N	\N	\N	\N	sau-tt-rel-12	https://tiktok.example.invalid/@acme/video/12	\N
\.


--
-- Data for Name: BrowserProfileBinding; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."BrowserProfileBinding" (id, "organizationId", provider, "profileId", name, active) FROM stdin;
77777777-0000-4000-8000-000000000001	11111111-1111-4111-8111-111111111111	bitbrowser	sau-prof-tt-1	Acme SAU TikTok Desktop	t
77777777-0000-4000-8000-000000000002	11111111-1111-4111-8111-111111111111	adspower	sau-prof-ig-1	Acme SAU IG Desktop	t
\.


--
-- Data for Name: BrowserPublicationDelivery; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."BrowserPublicationDelivery" ("workflowId", "organizationId", payload) FROM stdin;
post_aaaaaaaa-1111-4111-8111-000000000012	11111111-1111-4111-8111-111111111111	{"url": "https://tiktok.example.invalid/@acme/video/12", "postId": "ffffffff-0000-4000-8000-000000000012", "releaseId": "sau-tt-rel-12"}
\.


--
-- Data for Name: BrowserPublishingMerchant; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."BrowserPublishingMerchant" ("organizationId", "merchantId", enabled) FROM stdin;
11111111-1111-4111-8111-111111111111	merchant-1001	t
\.


--
-- Data for Name: Clipping; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Clipping" (id, "organizationId", url, status, error, title, thumbnail, duration, "maxClips", fit, integrations, "creditsId", "deletedAt", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: ClippingClip; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."ClippingClip" (id, "clippingId", title, content, start, "end", "trimStart", status, error, "mediaId", path, thumbnail, "draftedAt", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: Comments; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Comments" (id, content, "organizationId", "postId", "userId", "displayName", "parentId", "anchorStart", "anchorEnd", "anchorQuote", "resolvedAt", "createdAt", "updatedAt", "deletedAt") FROM stdin;
\.


--
-- Data for Name: Credits; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Credits" (id, "organizationId", credits, "createdAt", "updatedAt", type) FROM stdin;
\.


--
-- Data for Name: Customer; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Customer" (id, name, "orgId", "createdAt", "updatedAt", "deletedAt") FROM stdin;
\.


--
-- Data for Name: Errors; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Errors" (id, message, platform, "organizationId", "createdAt", "updatedAt", "postId", body) FROM stdin;
c1111111-1111-4111-8111-111111111111	Result confirmation overdue; review required	browser-instagram	11111111-1111-4111-8111-111111111111	2026-03-01 08:35:00	2026-03-01 08:35:00	ffffffff-0000-4000-8000-000000000011	{"workflowId":"post_aaaaaaaa-1111-4111-8111-000000000011","status":"needs_review"}
\.


--
-- Data for Name: ExisingPlugData; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."ExisingPlugData" (id, "integrationId", "methodName", value) FROM stdin;
\.


--
-- Data for Name: GitHub; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."GitHub" (id, login, name, token, "jobId", "organizationId", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: Integration; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Integration" (id, "internalId", "organizationId", name, "customName", picture, "browserBindingId", "providerIdentifier", type, token, disabled, "tokenExpiration", "refreshToken", profile, "deletedAt", "createdAt", "updatedAt", "inBetweenSteps", "refreshNeeded", "postingTimes", "customInstanceDetails", "customerId", "rootInternalId", "additionalSettings") FROM stdin;
eeeeeeee-0000-4000-8000-000000000001	fb-page-1001	11111111-1111-4111-8111-111111111111	Acme Facebook Page	\N	https://cdn.example.invalid/fb.png	\N	facebook	social	enc:v1:synth-fb-page-token-acme	f	2026-12-01 00:00:00	\N	{"id":"fb-page-1001","name":"Acme Facebook Page"}	\N	2024-11-03 09:00:00	2026-02-01 09:00:00	f	f	[{"time":120},{"time":400}]	\N	\N	\N	[]
eeeeeeee-0000-4000-8000-000000000002	ig-fb-1002	11111111-1111-4111-8111-111111111111	Acme IG via FB	\N	https://cdn.example.invalid/igfb.png	\N	instagram	social	enc:v1:synth-ig-fb-token-acme	f	2026-12-01 00:00:00	\N	{"id":"ig-fb-1002","name":"acme.ig.fb","pageId":"fb-page-1001"}	\N	2024-11-03 09:05:00	2026-02-01 09:05:00	f	f	[{"time":120},{"time":400}]	\N	\N	fb-page-1001	[]
eeeeeeee-0000-4000-8000-000000000003	ig-standalone-1003	11111111-1111-4111-8111-111111111111	Acme IG Standalone	\N	https://cdn.example.invalid/igsa.png	\N	instagram-standalone	social	enc:v1:synth-ig-standalone-token-acme	f	2026-11-15 00:00:00	\N	{"id":"ig-standalone-1003","name":"acme.standalone"}	\N	2025-01-10 09:00:00	2026-02-10 09:00:00	f	f	[{"time":120}]	\N	\N	\N	[]
eeeeeeee-0000-4000-8000-000000000004	yt-pending-1004	11111111-1111-4111-8111-111111111111	Pending YouTube Selection	\N	\N	\N	youtube	social	enc:v1:synth-yt-pending-token	f	2026-09-01 00:00:00	enc:v1:synth-yt-pending-refresh	{"id":"yt-pending-1004","name":"Pending YouTube Selection"}	\N	2025-06-01 10:00:00	2025-06-01 10:00:00	t	f	[{"time":120}]	\N	\N	\N	[]
eeeeeeee-0000-4000-8000-000000000005	mastodon:masto.example.invalid:1005	11111111-1111-4111-8111-111111111111	Acme Mastodon	\N	\N	\N	mastodon	social	enc:v1:synth-masto-token	f	\N	\N	{"id":"1005","name":"@acme@masto.example.invalid"}	\N	2025-02-01 09:00:00	2026-02-01 09:00:00	f	f	[{"time":120}]	{"url":"https://masto.example.invalid"}	\N	\N	[]
eeeeeeee-0000-4000-8000-000000000006	browser:beeeeeee-0000-4000-8000-000000000006	11111111-1111-4111-8111-111111111111	Acme SAU TikTok	\N	\N	77777777-0000-4000-8000-000000000001	browser-tiktok	social		f	\N	\N	\N	\N	2026-01-10 09:00:00	2026-02-15 09:00:00	f	f	[{"time":120}]	\N	\N	\N	[]
eeeeeeee-0000-4000-8000-000000000007	browser:beeeeeee-0000-4000-8000-000000000007	11111111-1111-4111-8111-111111111111	Acme SAU Instagram	\N	\N	77777777-0000-4000-8000-000000000002	browser-instagram	social		f	\N	\N	\N	\N	2026-01-10 09:05:00	2026-02-15 09:05:00	f	f	[{"time":120}]	\N	\N	\N	[]
eeeeeeee-0000-4000-8000-000000000008	x-2001	22222222-2222-4222-8222-222222222222	Beta on X	\N	\N	\N	x	social	enc:v1:synth-x-token-beta	f	\N	\N	{"id":"2001","name":"BetaStudio"}	\N	2025-01-16 09:00:00	2026-01-16 09:00:00	f	f	[{"time":120}]	\N	\N	\N	[]
eeeeeeee-0000-4000-8000-000000000009	fb-page-2002	22222222-2222-4222-8222-222222222222	Beta Facebook Page	\N	\N	\N	facebook	social	enc:v1:synth-fb-page-token-beta	f	2026-12-01 00:00:00	\N	{"id":"fb-page-2002","name":"Beta Facebook Page"}	\N	2025-01-20 09:00:00	2026-01-20 09:00:00	f	t	[{"time":120}]	\N	\N	\N	[]
\.


--
-- Data for Name: IntegrationsWebhooks; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."IntegrationsWebhooks" ("integrationId", "webhookId") FROM stdin;
\.


--
-- Data for Name: ItemUser; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."ItemUser" (id, "userId", key) FROM stdin;
\.


--
-- Data for Name: Media; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Media" (id, name, "originalName", path, "organizationId", "createdAt", "updatedAt", "deletedAt", "fileSize", type, thumbnail, alt, "thumbnailTimestamp", status, "processingError") FROM stdin;
cccccccc-0000-4000-8000-000000000001	hero-banner.png	Hero Banner.PNG	https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png	11111111-1111-4111-8111-111111111111	2025-01-10 08:00:00	2025-01-10 08:00:00	\N	245760	image	https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.thumb.png	Acme spring hero banner	\N	ready	\N
cccccccc-0000-4000-8000-000000000002	narrated-slides.mp4	Narrated Slides.mp4	https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/02/narrated-slides.mp4	11111111-1111-4111-8111-111111111111	2025-02-14 09:30:00	2025-02-14 09:35:00	\N	4194304	video	https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/02/narrated-slides.thumb.jpg	Pre-upgrade narrated slide video	1500	ready	\N
cccccccc-0000-4000-8000-000000000003	beta-promo.png	Beta Promo.png	https://synthblob.blob.core.windows.net/postiz/22222222-2222-4222-8222-222222222222/2025/03/beta-promo.png	22222222-2222-4222-8222-222222222222	2025-03-01 10:00:00	2025-03-01 10:00:00	\N	131072	image	\N	Beta studio promo	\N	ready	\N
cccccccc-0000-4000-8000-000000000004	sau-reel.mp4	SAU Reel.mp4	https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2026/02/sau-reel.mp4	11111111-1111-4111-8111-111111111111	2026-02-15 11:00:00	2026-02-15 11:00:00	\N	2097152	video	https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2026/02/sau-reel.thumb.jpg	SAU pre-download reel	500	ready	\N
cccccccc-0000-4000-8000-000000000005	deleted-draft.png	\N	https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/04/deleted-draft.png	11111111-1111-4111-8111-111111111111	2025-04-01 09:00:00	2025-04-02 09:00:00	2025-04-02 09:00:00	2048	image	\N	\N	\N	ready	\N
\.


--
-- Data for Name: Mentions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Mentions" (name, username, platform, "createdAt", "updatedAt", image) FROM stdin;
\.


--
-- Data for Name: Messages; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Messages" (id, "from", content, "groupId", special, "createdAt", "updatedAt", "deletedAt") FROM stdin;
\.


--
-- Data for Name: MessagesGroup; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."MessagesGroup" (id, "buyerOrganizationId", "buyerId", "sellerId", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: Notifications; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Notifications" (id, "organizationId", content, link, "createdAt", "updatedAt", "deletedAt") FROM stdin;
b1111111-1111-4111-8111-111111111111	11111111-1111-4111-8111-111111111111	Your post has been published on Acme Facebook Page	/launches	2026-02-10 09:30:06	2026-02-10 09:30:06	\N
b1111111-1111-4111-8111-111111111112	11111111-1111-4111-8111-111111111111	SAU publication requires review (Acme SAU Instagram)	/launches	2026-03-01 08:35:05	2026-03-01 08:35:05	\N
b1111111-1111-4111-8111-111111111113	22222222-2222-4222-8222-222222222222	Your post has been published on Beta on X	/launches	2026-02-20 15:00:06	2026-02-20 15:00:06	\N
b1111111-1111-4111-8111-111111111114	22222222-2222-4222-8222-222222222222	Deleted historical notification	\N	2026-01-01 00:00:00	2026-01-02 00:00:00	2026-01-02 00:00:00
\.


--
-- Data for Name: OAuthApp; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."OAuthApp" (id, "organizationId", name, description, "pictureId", "redirectUrl", "redirectUris", "clientId", "clientSecret", dynamic, "tokenEndpointAuthMethod", "createdAt", "updatedAt", "deletedAt") FROM stdin;
\.


--
-- Data for Name: OAuthAuthorization; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."OAuthAuthorization" (id, "oauthAppId", "userId", "organizationId", "accessToken", "authorizationCode", "codeExpiresAt", "codeChallenge", "codeChallengeMethod", "redirectUri", "revokedAt", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: OAuthSelfHostedAuthorization; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."OAuthSelfHostedAuthorization" (id, "oauthAppId", "mcpUrl", "apiKey", email, "accessToken", "authorizationCode", "codeExpiresAt", "codeChallenge", "codeChallengeMethod", "redirectUri", "revokedAt", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: OrderItems; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."OrderItems" (id, "orderId", "integrationId", quantity, price) FROM stdin;
\.


--
-- Data for Name: Orders; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Orders" (id, "buyerId", "sellerId", status, "messageGroupId", "captureId", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: Organization; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Organization" (id, name, description, "apiKey", "paymentId", "streakSince", "createdAt", "updatedAt", "deletedAt", "allowTrial", "isTrailing", shortlink) FROM stdin;
11111111-1111-4111-8111-111111111111	Acme Retail	synthetic merchant org 1	synth-api-key-acme	cus_synth_acme	2025-03-01 08:00:00	2024-11-02 09:00:00	2026-03-01 12:00:00	\N	t	f	ASK
22222222-2222-4222-8222-222222222222	Beta Studio	synthetic merchant org 2	synth-api-key-beta	\N	\N	2025-01-15 10:30:00	2026-02-20 18:45:00	\N	f	f	ASK
\.


--
-- Data for Name: PayoutProblems; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."PayoutProblems" (id, status, "orderId", "userId", "postId", amount, "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: Plugs; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Plugs" (id, "organizationId", "plugFunction", data, "integrationId", activated) FROM stdin;
\.


--
-- Data for Name: PopularPosts; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."PopularPosts" (id, category, topic, content, hook, "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: Post; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Post" ("browserDraftEditor", "browserWorkflowId", "browserDueAt", "browserClaimDeadlineAt", "browserImmediate", "browserLocked", id, state, "publishDate", "organizationId", "integrationId", content, delay, "group", "batchId", title, description, "parentPostId", "releaseId", "releaseURL", settings, image, "submittedForOrderId", "submittedForOrganizationId", "approvedSubmitForOrder", "creationMethod", "lastMessageId", "intervalInDays", error, "createdAt", "updatedAt", "deletedAt") FROM stdin;
\N	\N	\N	\N	f	f	ffffffff-0000-4000-8000-000000000001	PUBLISHED	2026-02-10 09:30:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000001	Acme spring launch on Facebook	0	grp-fb-launch	\N	Spring Launch	published fb post	\N	fb_rel_1001	https://facebook.example.invalid/acme/posts/1001	{"__type":"facebook","image":[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]}	[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-02-01 10:00:00	2026-02-10 09:30:05	\N
\N	\N	\N	\N	f	f	ffffffff-0000-4000-8000-000000000002	DRAFT	2026-06-01 10:00:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000001	Draft referencing pre-upgrade narrated slide video	0	grp-narrated-draft	\N	Narrated Slide Draft	\N	\N	\N	\N	{"__type":"facebook"}	[{"id":"cccccccc-0000-4000-8000-000000000002","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/02/narrated-slides.mp4","thumbnail":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/02/narrated-slides.thumb.jpg"}]	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-02-15 08:00:00	2026-02-15 08:00:00	\N
\N	\N	\N	\N	f	f	ffffffff-0000-4000-8000-000000000003	QUEUE	2026-12-10 14:00:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000001	Weekly recurring promo with Azure image	0	grp-recurring	\N	Weekly Promo	\N	\N	\N	\N	{"__type":"facebook"}	[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]	\N	\N	NO	UNKNOWN	\N	7	\N	2026-02-20 09:00:00	2026-02-20 09:00:00	\N
\N	\N	\N	\N	f	f	ffffffff-0000-4000-8000-000000000004	QUEUE	2026-12-10 14:00:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000001	Delayed follow-up comment on weekly promo	5	grp-recurring	\N	\N	\N	ffffffff-0000-4000-8000-000000000003	\N	\N	{"__type":"facebook"}	\N	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-02-20 09:01:00	2026-02-20 09:01:00	\N
\N	\N	\N	\N	f	f	ffffffff-0000-4000-8000-000000000005	QUEUE	2026-12-12 09:00:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000002	Legacy IG Story with AI disclosure	0	grp-ig-story	\N	\N	\N	\N	\N	\N	{"__type":"instagram","post_type":"story","is_ai_generated":true}	[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-02-22 10:00:00	2026-02-22 10:00:00	\N
\N	\N	\N	\N	f	f	ffffffff-0000-4000-8000-000000000006	QUEUE	2026-12-04 06:00:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000005	Mastodon post awaiting platform media/publish	0	grp-masto	\N	\N	\N	\N	\N	\N	{"__type":"mastodon"}	[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-02-25 11:00:00	2026-02-25 11:00:00	\N
\N	\N	\N	\N	f	f	ffffffff-0000-4000-8000-000000000007	QUEUE	2026-12-15 16:00:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000004	Scheduled post on pending YouTube channel	0	grp-yt-pending	\N	YT Pending Test	\N	\N	\N	\N	{"__type":"youtube","title":"YT Pending Test","type":"public"}	[{"id":"cccccccc-0000-4000-8000-000000000002","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/02/narrated-slides.mp4"}]	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-02-26 12:00:00	2026-02-26 12:00:00	\N
\N	post_aaaaaaaa-1111-4111-8111-000000000008	2026-12-04 07:00:00	2026-12-04 07:30:00	f	f	ffffffff-0000-4000-8000-000000000008	QUEUE	2026-12-04 07:00:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000006	SAU pre-downloaded TikTok video	0	grp-sau-predl	\N	\N	\N	\N	\N	\N	{"__type":"browser-tiktok"}	[{"id":"cccccccc-0000-4000-8000-000000000004","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2026/02/sau-reel.mp4"}]	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-02-27 09:00:00	2026-02-27 09:00:00	\N
\N	post_aaaaaaaa-1111-4111-8111-000000000009	2026-12-04 06:10:00	2026-12-04 06:40:00	f	t	ffffffff-0000-4000-8000-000000000009	QUEUE	2026-12-04 06:10:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000006	SAU handed-off TikTok video (locked)	0	grp-sau-handoff	\N	\N	\N	\N	\N	\N	{"__type":"browser-tiktok"}	[{"id":"cccccccc-0000-4000-8000-000000000004","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2026/02/sau-reel.mp4"}]	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-02-27 09:05:00	2026-02-27 09:05:00	\N
\N	post_aaaaaaaa-1111-4111-8111-000000000010	2026-12-04 05:30:00	2026-12-04 06:00:00	f	t	ffffffff-0000-4000-8000-000000000010	QUEUE	2026-12-04 05:30:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000007	SAU awaiting platform receipt (unknown)	0	grp-sau-awaiting	\N	\N	\N	\N	\N	\N	{"__type":"browser-instagram"}	[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-02-27 09:10:00	2026-02-27 09:10:00	\N
\N	post_aaaaaaaa-1111-4111-8111-000000000011	2026-03-01 08:00:00	2026-03-01 08:30:00	f	t	ffffffff-0000-4000-8000-000000000011	ERROR	2026-03-01 08:00:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000007	SAU needs review after overdue result	0	grp-sau-review	\N	\N	\N	\N	\N	\N	{"__type":"browser-instagram"}	[{"id":"cccccccc-0000-4000-8000-000000000001","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2025/01/hero-banner.png"}]	\N	\N	NO	UNKNOWN	\N	\N	Result confirmation overdue; review required	2026-02-28 08:00:00	2026-03-01 09:00:00	\N
\N	post_aaaaaaaa-1111-4111-8111-000000000012	2026-02-18 12:00:00	2026-02-18 12:30:00	f	f	ffffffff-0000-4000-8000-000000000012	PUBLISHED	2026-02-18 12:00:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000006	SAU published post	0	grp-sau-pub	\N	\N	\N	\N	sau-tt-rel-12	https://tiktok.example.invalid/@acme/video/12	{"__type":"browser-tiktok"}	[{"id":"cccccccc-0000-4000-8000-000000000004","path":"https://synthblob.blob.core.windows.net/postiz/11111111-1111-4111-8111-111111111111/2026/02/sau-reel.mp4"}]	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-02-18 11:00:00	2026-02-18 12:02:00	\N
\N	\N	\N	\N	f	f	ffffffff-0000-4000-8000-000000000013	PUBLISHED	2026-02-20 15:00:00	22222222-2222-4222-8222-222222222222	eeeeeeee-0000-4000-8000-000000000008	Beta Studio announcement on X	0	grp-beta-x	\N	\N	\N	\N	x-rel-2001	https://x.example.invalid/BetaStudio/status/2001	{"__type":"x"}	[{"id":"cccccccc-0000-4000-8000-000000000003","path":"https://synthblob.blob.core.windows.net/postiz/22222222-2222-4222-8222-222222222222/2025/03/beta-promo.png"}]	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-02-20 14:00:00	2026-02-20 15:00:05	\N
\N	\N	\N	\N	f	f	ffffffff-0000-4000-8000-000000000014	PUBLISHED	2026-01-05 10:00:00	11111111-1111-4111-8111-111111111111	eeeeeeee-0000-4000-8000-000000000001	Soft-deleted historical post	0	grp-deleted	\N	\N	\N	\N	fb_rel_deleted	https://facebook.example.invalid/acme/posts/999	\N	\N	\N	\N	NO	UNKNOWN	\N	\N	\N	2026-01-05 09:00:00	2026-01-06 09:00:00	2026-01-06 09:00:00
\.


--
-- Data for Name: Sets; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Sets" (id, "organizationId", name, content, "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: Signatures; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Signatures" (id, "organizationId", content, "autoAdd", "createdAt", "updatedAt", "deletedAt") FROM stdin;
\.


--
-- Data for Name: SocialMediaAgency; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."SocialMediaAgency" (id, "userId", name, "logoId", website, slug, facebook, instagram, twitter, "linkedIn", youtube, tiktok, "otherSocialMedia", "shortDescription", description, approved, "createdAt", "updatedAt", "deletedAt") FROM stdin;
\.


--
-- Data for Name: SocialMediaAgencyNiche; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."SocialMediaAgencyNiche" ("agencyId", niche) FROM stdin;
\.


--
-- Data for Name: Star; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Star" (id, stars, "totalStars", forks, "totalForks", login, date, "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: Subscription; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Subscription" (id, "organizationId", "subscriptionTier", provider, identifier, "cancelAt", period, "totalChannels", "isLifetime", "createdAt", "updatedAt", "deletedAt") FROM stdin;
dddddddd-0000-4000-8000-000000000001	11111111-1111-4111-8111-111111111111	PRO	stripe	sub_synth_acme	\N	MONTHLY	15	f	2024-11-02 09:10:00	2026-02-01 00:00:00	\N
dddddddd-0000-4000-8000-000000000002	22222222-2222-4222-8222-222222222222	STANDARD	stripe	sub_synth_beta	2027-01-01 00:00:00	YEARLY	5	f	2025-01-15 10:45:00	2026-01-20 18:45:00	\N
\.


--
-- Data for Name: Tags; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Tags" (id, name, color, "orgId", "deletedAt", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: TagsPosts; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."TagsPosts" ("postId", "tagId", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: ThirdParty; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."ThirdParty" (id, "organizationId", identifier, name, "internalId", "apiKey", "createdAt", "updatedAt", "deletedAt") FROM stdin;
\.


--
-- Data for Name: Trending; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Trending" (id, "trendingList", language, hash, date, "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: TrendingLog; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."TrendingLog" (id, language, date) FROM stdin;
\.


--
-- Data for Name: UsedCodes; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."UsedCodes" (id, code, "orgId", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: User; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."User" (id, email, password, "providerName", name, "lastName", "isSuperAdmin", bio, audience, "pictureId", "providerId", timezone, "timezoneName", "createdAt", "updatedAt", "lastReadNotifications", "inviteId", activated, account, "connectedAccount", "lastOnline", ip, agent, "deletedAt", "sendSuccessEmails", "sendFailureEmails", "sendStreakEmails") FROM stdin;
aaaaaaaa-0000-4000-8000-000000000001	merchant-1001@sso.merchant	\N	GENERIC	Alice	Merchant	f	merchant shared account 1	12	\N	merchant-1001	480	Asia/Shanghai	2024-11-02 09:05:00	2026-03-01 12:05:00	2026-02-28 07:00:00	\N	t	merchant-1001	t	2026-03-01 11:59:00	203.0.113.10	\N	\N	t	t	t
aaaaaaaa-0000-4000-8000-000000000002	bob@example.invalid	$2b$10$synthetic.hash.not.a.real.credential	LOCAL	Bob	Studio	f	\N	0	\N	\N	-300	America/New_York	2025-01-15 10:35:00	2026-02-01 09:00:00	2026-02-01 09:00:00	\N	t	\N	f	2026-02-01 08:59:00	\N	\N	\N	t	t	f
aaaaaaaa-0000-4000-8000-000000000003	carol@example.invalid	\N	GENERIC	Carol	Operator	f	\N	0	\N	merchant-1002	60	Europe/London	2025-02-02 14:00:00	2026-02-02 14:00:00	2026-02-02 14:00:00	\N	t	merchant-1002	f	2026-02-02 14:00:00	\N	\N	\N	t	t	t
\.


--
-- Data for Name: UserOrganization; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."UserOrganization" (id, "userId", "organizationId", disabled, role, "createdAt", "updatedAt") FROM stdin;
bbbbbbbb-0000-4000-8000-000000000001	aaaaaaaa-0000-4000-8000-000000000001	11111111-1111-4111-8111-111111111111	f	SUPERADMIN	2024-11-02 09:00:00	2024-11-02 09:00:00
bbbbbbbb-0000-4000-8000-000000000002	aaaaaaaa-0000-4000-8000-000000000001	22222222-2222-4222-8222-222222222222	f	ADMIN	2025-01-20 11:00:00	2025-01-20 11:00:00
bbbbbbbb-0000-4000-8000-000000000003	aaaaaaaa-0000-4000-8000-000000000002	22222222-2222-4222-8222-222222222222	f	SUPERADMIN	2025-01-15 10:40:00	2025-01-15 10:40:00
bbbbbbbb-0000-4000-8000-000000000004	aaaaaaaa-0000-4000-8000-000000000003	11111111-1111-4111-8111-111111111111	t	USER	2025-02-02 14:05:00	2025-02-02 14:05:00
\.


--
-- Data for Name: Webhooks; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public."Webhooks" (id, name, "organizationId", url, "deletedAt", "createdAt", "updatedAt") FROM stdin;
\.


--
-- Data for Name: mastra_agent_versions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_agent_versions (id, "agentId", "versionNumber", name, description, instructions, model, tools, "defaultOptions", workflows, agents, "integrationTools", "inputProcessors", "outputProcessors", memory, scorers, "mcpClients", "requestContextSchema", workspace, skills, "skillsFormat", "changedFields", "changeMessage", "createdAt", "createdAtZ", durable, browser, "toolProviders") FROM stdin;
\.


--
-- Data for Name: mastra_agents; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_agents (id, status, "activeVersionId", "authorId", metadata, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ", visibility, "favoriteCount") FROM stdin;
\.


--
-- Data for Name: mastra_ai_spans; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_ai_spans ("traceId", "spanId", "parentSpanId", name, scope, "spanType", attributes, metadata, links, input, output, error, "startedAt", "endedAt", "createdAt", "updatedAt", "isEvent", "startedAtZ", "endedAtZ", "createdAtZ", "updatedAtZ", "entityType", "entityId", "entityName", "parentEntityType", "parentEntityId", "parentEntityName", "rootEntityType", "rootEntityId", "rootEntityName", "userId", "organizationId", "resourceId", "runId", "sessionId", "threadId", "requestId", environment, "serviceName", "experimentId", source, tags, "requestContext", "entityVersionId", "parentEntityVersionId", "rootEntityVersionId") FROM stdin;
\.


--
-- Data for Name: mastra_background_tasks; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_background_tasks (id, tool_call_id, tool_name, agent_id, run_id, thread_id, resource_id, status, args, result, error, suspend_payload, retry_count, max_retries, timeout_ms, "createdAt", "startedAt", "suspendedAt", "completedAt", "createdAtZ", "startedAtZ", "suspendedAtZ", "completedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_channel_config; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_channel_config (platform, data, "updatedAt", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_channel_installations; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_channel_installations (id, platform, "agentId", status, "webhookId", data, "configHash", error, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_dataset_items; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_dataset_items (id, "datasetId", "datasetVersion", "validTo", "isDeleted", input, "groundTruth", "requestContext", metadata, source, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ", "expectedTrajectory", "organizationId", "projectId", "toolMocks", "unmockedToolPolicy", "scorerIds", "externalId") FROM stdin;
\.


--
-- Data for Name: mastra_dataset_versions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_dataset_versions (id, "datasetId", version, "createdAt", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_datasets; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_datasets (id, name, description, metadata, "inputSchema", "groundTruthSchema", "requestContextSchema", tags, "targetType", "targetIds", "scorerIds", version, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ", "organizationId", "projectId", "candidateKey", "candidateId") FROM stdin;
\.


--
-- Data for Name: mastra_evals; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_evals (input, output, result, agent_name, metric_name, instructions, test_info, global_run_id, run_id, created_at, "createdAt", "created_atZ", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_experiment_results; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_experiment_results (id, "experimentId", "itemId", "itemDatasetVersion", input, output, "groundTruth", error, "startedAt", "completedAt", "retryCount", "traceId", status, tags, "createdAt", "startedAtZ", "completedAtZ", "createdAtZ", comment, "toolMockReport", metadata, "organizationId", "projectId", attempt) FROM stdin;
\.


--
-- Data for Name: mastra_experiments; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_experiments (id, name, description, metadata, "datasetId", "datasetVersion", "targetType", "targetId", status, "totalItems", "succeededCount", "failedCount", "skippedCount", "startedAt", "completedAt", "agentVersion", "createdAt", "updatedAt", "startedAtZ", "completedAtZ", "createdAtZ", "updatedAtZ", "organizationId", "projectId", provenance, "runnerAttestation", "experimentSetId", "comparisonId", "variantId", "trialIndex", "scorerIds") FROM stdin;
\.


--
-- Data for Name: mastra_favorites; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_favorites ("userId", "entityType", "entityId", "createdAt", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_knowledge_activity; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_knowledge_activity (id, action, "recordType", "recordId", scope, "scopeKey", "sourceThreadId", "createdAt", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_knowledge_cursors; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_knowledge_cursors ("sourceThreadId", agent, "lastKnowledgeId", "updatedAt", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_knowledge_mentions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_knowledge_mentions ("sourceType", "sourceId", "recordId") FROM stdin;
\.


--
-- Data for Name: mastra_knowledge_nodes; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_knowledge_nodes (id, type, name, "canonicalName", kind, content, description, scope, "scopeKey", version, "mergedInto", "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_knowledge_records; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_knowledge_records (id, node, text, scope, "scopeKey", "sourceThreadId", "capturedAt", "when", "maxScope", metadata, "deletedAt", "deletedBy", "capturedAtZ", "whenZ", "deletedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_knowledge_semantic_outbox; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_knowledge_semantic_outbox (id, "idempotencyKey", "documentId", "documentType", operation, scope, "scopeKey", status, attempts, "availableAt", "claimedAt", "claimedBy", "createdAt", "completedAt", "availableAtZ", "claimedAtZ", "createdAtZ", "completedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_mcp_client_versions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_mcp_client_versions (id, "mcpClientId", "versionNumber", name, description, servers, "changedFields", "changeMessage", "createdAt", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_mcp_clients; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_mcp_clients (id, status, "activeVersionId", "authorId", metadata, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_mcp_server_versions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_mcp_server_versions (id, "mcpServerId", "versionNumber", name, version, description, instructions, repository, "releaseDate", "isLatest", "packageCanonical", tools, agents, workflows, "changedFields", "changeMessage", "createdAt", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_mcp_servers; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_mcp_servers (id, status, "activeVersionId", "authorId", metadata, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_messages; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_messages (id, thread_id, content, role, type, "createdAt", "resourceId", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_notifications; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_notifications (id, "threadId", source, kind, priority, status, summary, payload, "resourceId", "agentId", "sourceId", "dedupeKey", "coalesceKey", "coalescedCount", attributes, "createdAt", "updatedAt", "deliveredAt", "seenAt", "dismissedAt", "archivedAt", "discardedAt", "deliverAt", "summaryAt", "deliveryReason", "deliveryAttempts", "lastDeliveryAttemptAt", "lastDeliveryError", "deliveredSignalId", "summarySignalId", metadata, "createdAtZ", "updatedAtZ", "deliveredAtZ", "seenAtZ", "dismissedAtZ", "archivedAtZ", "discardedAtZ", "deliverAtZ", "summaryAtZ", "lastDeliveryAttemptAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_observational_memory; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_observational_memory (id, "lookupKey", scope, "resourceId", "threadId", "activeObservations", "activeObservationsPendingUpdate", "originType", config, "generationCount", "lastObservedAt", "lastReflectionAt", "pendingMessageTokens", "totalTokensObserved", "observationTokenCount", "isObserving", "isReflecting", "observedMessageIds", "observedTimezone", "bufferedObservations", "bufferedObservationTokens", "bufferedMessageIds", "bufferedReflection", "bufferedReflectionTokens", "bufferedReflectionInputTokens", "reflectedObservationLineCount", "bufferedObservationChunks", "isBufferingObservation", "isBufferingReflection", "lastBufferedAtTokens", "lastBufferedAtTime", metadata, "createdAt", "updatedAt", "lastObservedAtZ", "lastReflectionAtZ", "lastBufferedAtTimeZ", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_prompt_block_versions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_prompt_block_versions (id, "blockId", "versionNumber", name, description, content, rules, "requestContextSchema", "changedFields", "changeMessage", "createdAt", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_prompt_blocks; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_prompt_blocks (id, status, "activeVersionId", "authorId", metadata, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_resources; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_resources (id, "workingMemory", metadata, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_schedule_triggers; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_schedule_triggers (id, schedule_id, run_id, scheduled_fire_at, actual_fire_at, outcome, error, trigger_kind, parent_trigger_id, metadata) FROM stdin;
\.


--
-- Data for Name: mastra_schedules; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_schedules (id, target, cron, timezone, status, next_fire_at, last_fire_at, last_run_id, created_at, updated_at, metadata, owner_type, owner_id) FROM stdin;
\.


--
-- Data for Name: mastra_scorer_definition_versions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_scorer_definition_versions (id, "scorerDefinitionId", "versionNumber", name, description, type, model, instructions, "scoreRange", "presetConfig", "defaultSampling", "changedFields", "changeMessage", "createdAt", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_scorer_definitions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_scorer_definitions (id, status, "activeVersionId", "authorId", metadata, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ", "organizationId", "projectId") FROM stdin;
\.


--
-- Data for Name: mastra_scorers; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_scorers (id, "scorerId", "traceId", "runId", scorer, "preprocessStepResult", "extractStepResult", "analyzeStepResult", score, reason, metadata, "preprocessPrompt", "extractPrompt", "generateScorePrompt", "generateReasonPrompt", "analyzePrompt", "reasonPrompt", input, output, "additionalContext", "runtimeContext", "entityType", entity, "entityId", source, "resourceId", "threadId", "createdAt", "updatedAt", "createdAtZ", "updatedAtZ", "spanId", "requestContext", "organizationId", "projectId", "batchId", "datasetId", "datasetItemId") FROM stdin;
\.


--
-- Data for Name: mastra_skill_blobs; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_skill_blobs (hash, content, size, "mimeType", "createdAt", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_skill_versions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_skill_versions (id, "skillId", "versionNumber", name, description, instructions, license, compatibility, source, "references", scripts, assets, metadata, tree, "changedFields", "changeMessage", "createdAt", "createdAtZ", files) FROM stdin;
\.


--
-- Data for Name: mastra_skills; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_skills (id, status, "activeVersionId", "authorId", "createdAt", "updatedAt", "createdAtZ", "updatedAtZ", visibility, "favoriteCount") FROM stdin;
\.


--
-- Data for Name: mastra_thread_state; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_thread_state ("threadId", type, value, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_threads; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_threads (id, "resourceId", title, metadata, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_tool_provider_connections; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_tool_provider_connections ("authorId", "providerId", "connectionId", toolkit, label, scope, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_traces; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_traces (id, "parentSpanId", name, "traceId", scope, kind, attributes, status, events, links, other, "startTime", "endTime", "createdAt", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_workflow_definitions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_workflow_definitions (id, description, metadata, "inputSchema", "outputSchema", "stateSchema", "requestContextSchema", graph, schedule, status, source, "authorId", "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_workflow_snapshot; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_workflow_snapshot (workflow_name, run_id, "resourceId", snapshot, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_workspace_versions; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_workspace_versions (id, "workspaceId", "versionNumber", name, description, filesystem, sandbox, mounts, search, skills, tools, "autoSync", "operationTimeout", "changedFields", "changeMessage", "createdAt", "createdAtZ") FROM stdin;
\.


--
-- Data for Name: mastra_workspaces; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.mastra_workspaces (id, status, "activeVersionId", "authorId", metadata, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ") FROM stdin;
\.


--
-- Name: AcceptedOrganizationInvite AcceptedOrganizationInvite_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AcceptedOrganizationInvite"
    ADD CONSTRAINT "AcceptedOrganizationInvite_pkey" PRIMARY KEY ("userId", "inviteId");


--
-- Name: Announcement Announcement_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Announcement"
    ADD CONSTRAINT "Announcement_pkey" PRIMARY KEY (id);


--
-- Name: AutoPost AutoPost_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AutoPost"
    ADD CONSTRAINT "AutoPost_pkey" PRIMARY KEY (id);


--
-- Name: BrowserPostOccurrence BrowserPostOccurrence_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BrowserPostOccurrence"
    ADD CONSTRAINT "BrowserPostOccurrence_pkey" PRIMARY KEY ("workflowId");


--
-- Name: BrowserProfileBinding BrowserProfileBinding_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BrowserProfileBinding"
    ADD CONSTRAINT "BrowserProfileBinding_pkey" PRIMARY KEY (id);


--
-- Name: BrowserPublicationDelivery BrowserPublicationDelivery_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BrowserPublicationDelivery"
    ADD CONSTRAINT "BrowserPublicationDelivery_pkey" PRIMARY KEY ("workflowId");


--
-- Name: BrowserPublishingMerchant BrowserPublishingMerchant_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BrowserPublishingMerchant"
    ADD CONSTRAINT "BrowserPublishingMerchant_pkey" PRIMARY KEY ("organizationId");


--
-- Name: ClippingClip ClippingClip_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ClippingClip"
    ADD CONSTRAINT "ClippingClip_pkey" PRIMARY KEY (id);


--
-- Name: Clipping Clipping_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Clipping"
    ADD CONSTRAINT "Clipping_pkey" PRIMARY KEY (id);


--
-- Name: Comments Comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Comments"
    ADD CONSTRAINT "Comments_pkey" PRIMARY KEY (id);


--
-- Name: Credits Credits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Credits"
    ADD CONSTRAINT "Credits_pkey" PRIMARY KEY (id);


--
-- Name: Customer Customer_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Customer"
    ADD CONSTRAINT "Customer_pkey" PRIMARY KEY (id);


--
-- Name: Errors Errors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Errors"
    ADD CONSTRAINT "Errors_pkey" PRIMARY KEY (id);


--
-- Name: ExisingPlugData ExisingPlugData_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ExisingPlugData"
    ADD CONSTRAINT "ExisingPlugData_pkey" PRIMARY KEY (id);


--
-- Name: GitHub GitHub_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GitHub"
    ADD CONSTRAINT "GitHub_pkey" PRIMARY KEY (id);


--
-- Name: Integration Integration_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Integration"
    ADD CONSTRAINT "Integration_pkey" PRIMARY KEY (id);


--
-- Name: IntegrationsWebhooks IntegrationsWebhooks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."IntegrationsWebhooks"
    ADD CONSTRAINT "IntegrationsWebhooks_pkey" PRIMARY KEY ("integrationId", "webhookId");


--
-- Name: ItemUser ItemUser_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ItemUser"
    ADD CONSTRAINT "ItemUser_pkey" PRIMARY KEY (id);


--
-- Name: Media Media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Media"
    ADD CONSTRAINT "Media_pkey" PRIMARY KEY (id);


--
-- Name: Mentions Mentions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Mentions"
    ADD CONSTRAINT "Mentions_pkey" PRIMARY KEY (name, username, platform, image);


--
-- Name: MessagesGroup MessagesGroup_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."MessagesGroup"
    ADD CONSTRAINT "MessagesGroup_pkey" PRIMARY KEY (id);


--
-- Name: Messages Messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Messages"
    ADD CONSTRAINT "Messages_pkey" PRIMARY KEY (id);


--
-- Name: Notifications Notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Notifications"
    ADD CONSTRAINT "Notifications_pkey" PRIMARY KEY (id);


--
-- Name: OAuthApp OAuthApp_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OAuthApp"
    ADD CONSTRAINT "OAuthApp_pkey" PRIMARY KEY (id);


--
-- Name: OAuthAuthorization OAuthAuthorization_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OAuthAuthorization"
    ADD CONSTRAINT "OAuthAuthorization_pkey" PRIMARY KEY (id);


--
-- Name: OAuthSelfHostedAuthorization OAuthSelfHostedAuthorization_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OAuthSelfHostedAuthorization"
    ADD CONSTRAINT "OAuthSelfHostedAuthorization_pkey" PRIMARY KEY (id);


--
-- Name: OrderItems OrderItems_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrderItems"
    ADD CONSTRAINT "OrderItems_pkey" PRIMARY KEY (id);


--
-- Name: Orders Orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Orders"
    ADD CONSTRAINT "Orders_pkey" PRIMARY KEY (id);


--
-- Name: Organization Organization_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Organization"
    ADD CONSTRAINT "Organization_pkey" PRIMARY KEY (id);


--
-- Name: PayoutProblems PayoutProblems_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PayoutProblems"
    ADD CONSTRAINT "PayoutProblems_pkey" PRIMARY KEY (id);


--
-- Name: Plugs Plugs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Plugs"
    ADD CONSTRAINT "Plugs_pkey" PRIMARY KEY (id);


--
-- Name: PopularPosts PopularPosts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PopularPosts"
    ADD CONSTRAINT "PopularPosts_pkey" PRIMARY KEY (id);


--
-- Name: Post Post_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Post"
    ADD CONSTRAINT "Post_pkey" PRIMARY KEY (id);


--
-- Name: Sets Sets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Sets"
    ADD CONSTRAINT "Sets_pkey" PRIMARY KEY (id);


--
-- Name: Signatures Signatures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Signatures"
    ADD CONSTRAINT "Signatures_pkey" PRIMARY KEY (id);


--
-- Name: SocialMediaAgencyNiche SocialMediaAgencyNiche_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SocialMediaAgencyNiche"
    ADD CONSTRAINT "SocialMediaAgencyNiche_pkey" PRIMARY KEY ("agencyId", niche);


--
-- Name: SocialMediaAgency SocialMediaAgency_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SocialMediaAgency"
    ADD CONSTRAINT "SocialMediaAgency_pkey" PRIMARY KEY (id);


--
-- Name: Star Star_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Star"
    ADD CONSTRAINT "Star_pkey" PRIMARY KEY (id);


--
-- Name: Subscription Subscription_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Subscription"
    ADD CONSTRAINT "Subscription_pkey" PRIMARY KEY (id);


--
-- Name: TagsPosts TagsPosts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TagsPosts"
    ADD CONSTRAINT "TagsPosts_pkey" PRIMARY KEY ("postId", "tagId");


--
-- Name: Tags Tags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Tags"
    ADD CONSTRAINT "Tags_pkey" PRIMARY KEY (id);


--
-- Name: ThirdParty ThirdParty_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ThirdParty"
    ADD CONSTRAINT "ThirdParty_pkey" PRIMARY KEY (id);


--
-- Name: TrendingLog TrendingLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrendingLog"
    ADD CONSTRAINT "TrendingLog_pkey" PRIMARY KEY (id);


--
-- Name: Trending Trending_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Trending"
    ADD CONSTRAINT "Trending_pkey" PRIMARY KEY (id);


--
-- Name: UsedCodes UsedCodes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UsedCodes"
    ADD CONSTRAINT "UsedCodes_pkey" PRIMARY KEY (id);


--
-- Name: UserOrganization UserOrganization_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserOrganization"
    ADD CONSTRAINT "UserOrganization_pkey" PRIMARY KEY (id);


--
-- Name: User User_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."User"
    ADD CONSTRAINT "User_pkey" PRIMARY KEY (id);


--
-- Name: Webhooks Webhooks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Webhooks"
    ADD CONSTRAINT "Webhooks_pkey" PRIMARY KEY (id);


--
-- Name: mastra_agent_versions mastra_agent_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_agent_versions
    ADD CONSTRAINT mastra_agent_versions_pkey PRIMARY KEY (id);


--
-- Name: mastra_agents mastra_agents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_agents
    ADD CONSTRAINT mastra_agents_pkey PRIMARY KEY (id);


--
-- Name: mastra_background_tasks mastra_background_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_background_tasks
    ADD CONSTRAINT mastra_background_tasks_pkey PRIMARY KEY (id);


--
-- Name: mastra_channel_config mastra_channel_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_channel_config
    ADD CONSTRAINT mastra_channel_config_pkey PRIMARY KEY (platform);


--
-- Name: mastra_channel_installations mastra_channel_installations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_channel_installations
    ADD CONSTRAINT mastra_channel_installations_pkey PRIMARY KEY (id);


--
-- Name: mastra_dataset_items mastra_dataset_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_dataset_items
    ADD CONSTRAINT mastra_dataset_items_pkey PRIMARY KEY (id, "datasetVersion");


--
-- Name: mastra_dataset_versions mastra_dataset_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_dataset_versions
    ADD CONSTRAINT mastra_dataset_versions_pkey PRIMARY KEY (id);


--
-- Name: mastra_datasets mastra_datasets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_datasets
    ADD CONSTRAINT mastra_datasets_pkey PRIMARY KEY (id);


--
-- Name: mastra_experiment_results mastra_experiment_results_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_experiment_results
    ADD CONSTRAINT mastra_experiment_results_pkey PRIMARY KEY (id);


--
-- Name: mastra_experiments mastra_experiments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_experiments
    ADD CONSTRAINT mastra_experiments_pkey PRIMARY KEY (id);


--
-- Name: mastra_favorites mastra_favorites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_favorites
    ADD CONSTRAINT mastra_favorites_pkey PRIMARY KEY ("userId", "entityType", "entityId");


--
-- Name: mastra_knowledge_activity mastra_knowledge_activity_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_knowledge_activity
    ADD CONSTRAINT mastra_knowledge_activity_pkey PRIMARY KEY (id);


--
-- Name: mastra_knowledge_cursors mastra_knowledge_cursors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_knowledge_cursors
    ADD CONSTRAINT mastra_knowledge_cursors_pkey PRIMARY KEY ("sourceThreadId", agent);


--
-- Name: mastra_knowledge_mentions mastra_knowledge_mentions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_knowledge_mentions
    ADD CONSTRAINT mastra_knowledge_mentions_pkey PRIMARY KEY ("sourceType", "sourceId", "recordId");


--
-- Name: mastra_knowledge_nodes mastra_knowledge_nodes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_knowledge_nodes
    ADD CONSTRAINT mastra_knowledge_nodes_pkey PRIMARY KEY (id);


--
-- Name: mastra_knowledge_records mastra_knowledge_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_knowledge_records
    ADD CONSTRAINT mastra_knowledge_records_pkey PRIMARY KEY (id);


--
-- Name: mastra_knowledge_semantic_outbox mastra_knowledge_semantic_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_knowledge_semantic_outbox
    ADD CONSTRAINT mastra_knowledge_semantic_outbox_pkey PRIMARY KEY (id);


--
-- Name: mastra_mcp_client_versions mastra_mcp_client_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_mcp_client_versions
    ADD CONSTRAINT mastra_mcp_client_versions_pkey PRIMARY KEY (id);


--
-- Name: mastra_mcp_clients mastra_mcp_clients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_mcp_clients
    ADD CONSTRAINT mastra_mcp_clients_pkey PRIMARY KEY (id);


--
-- Name: mastra_mcp_server_versions mastra_mcp_server_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_mcp_server_versions
    ADD CONSTRAINT mastra_mcp_server_versions_pkey PRIMARY KEY (id);


--
-- Name: mastra_mcp_servers mastra_mcp_servers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_mcp_servers
    ADD CONSTRAINT mastra_mcp_servers_pkey PRIMARY KEY (id);


--
-- Name: mastra_messages mastra_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_messages
    ADD CONSTRAINT mastra_messages_pkey PRIMARY KEY (id);


--
-- Name: mastra_observational_memory mastra_observational_memory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_observational_memory
    ADD CONSTRAINT mastra_observational_memory_pkey PRIMARY KEY (id);


--
-- Name: mastra_prompt_block_versions mastra_prompt_block_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_prompt_block_versions
    ADD CONSTRAINT mastra_prompt_block_versions_pkey PRIMARY KEY (id);


--
-- Name: mastra_prompt_blocks mastra_prompt_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_prompt_blocks
    ADD CONSTRAINT mastra_prompt_blocks_pkey PRIMARY KEY (id);


--
-- Name: mastra_resources mastra_resources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_resources
    ADD CONSTRAINT mastra_resources_pkey PRIMARY KEY (id);


--
-- Name: mastra_schedule_triggers mastra_schedule_triggers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_schedule_triggers
    ADD CONSTRAINT mastra_schedule_triggers_pkey PRIMARY KEY (id);


--
-- Name: mastra_schedules mastra_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_schedules
    ADD CONSTRAINT mastra_schedules_pkey PRIMARY KEY (id);


--
-- Name: mastra_scorer_definition_versions mastra_scorer_definition_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_scorer_definition_versions
    ADD CONSTRAINT mastra_scorer_definition_versions_pkey PRIMARY KEY (id);


--
-- Name: mastra_scorer_definitions mastra_scorer_definitions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_scorer_definitions
    ADD CONSTRAINT mastra_scorer_definitions_pkey PRIMARY KEY (id);


--
-- Name: mastra_scorers mastra_scorers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_scorers
    ADD CONSTRAINT mastra_scorers_pkey PRIMARY KEY (id);


--
-- Name: mastra_skill_blobs mastra_skill_blobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_skill_blobs
    ADD CONSTRAINT mastra_skill_blobs_pkey PRIMARY KEY (hash);


--
-- Name: mastra_skill_versions mastra_skill_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_skill_versions
    ADD CONSTRAINT mastra_skill_versions_pkey PRIMARY KEY (id);


--
-- Name: mastra_skills mastra_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_skills
    ADD CONSTRAINT mastra_skills_pkey PRIMARY KEY (id);


--
-- Name: mastra_thread_state mastra_thread_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_thread_state
    ADD CONSTRAINT mastra_thread_state_pkey PRIMARY KEY ("threadId", type);


--
-- Name: mastra_threads mastra_threads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_threads
    ADD CONSTRAINT mastra_threads_pkey PRIMARY KEY (id);


--
-- Name: mastra_tool_provider_connections mastra_tool_provider_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_tool_provider_connections
    ADD CONSTRAINT mastra_tool_provider_connections_pkey PRIMARY KEY ("authorId", "providerId", "connectionId");


--
-- Name: mastra_traces mastra_traces_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_traces
    ADD CONSTRAINT mastra_traces_pkey PRIMARY KEY (id);


--
-- Name: mastra_workflow_definitions mastra_workflow_definitions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_workflow_definitions
    ADD CONSTRAINT mastra_workflow_definitions_pkey PRIMARY KEY (id);


--
-- Name: mastra_workspace_versions mastra_workspace_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_workspace_versions
    ADD CONSTRAINT mastra_workspace_versions_pkey PRIMARY KEY (id);


--
-- Name: mastra_workspaces mastra_workspaces_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_workspaces
    ADD CONSTRAINT mastra_workspaces_pkey PRIMARY KEY (id);


--
-- Name: mastra_ai_spans public_mastra_ai_spans_traceid_spanid_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mastra_ai_spans
    ADD CONSTRAINT public_mastra_ai_spans_traceid_spanid_pk PRIMARY KEY ("traceId", "spanId");


--
-- Name: AutoPost_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AutoPost_deletedAt_idx" ON public."AutoPost" USING btree ("deletedAt");


--
-- Name: BrowserPostOccurrence_postId_dueAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BrowserPostOccurrence_postId_dueAt_idx" ON public."BrowserPostOccurrence" USING btree ("postId", "dueAt");


--
-- Name: BrowserPostOccurrence_reviewRequiredAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BrowserPostOccurrence_reviewRequiredAt_idx" ON public."BrowserPostOccurrence" USING btree ("reviewRequiredAt");


--
-- Name: BrowserPostOccurrence_revocationPending_workflowId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BrowserPostOccurrence_revocationPending_workflowId_idx" ON public."BrowserPostOccurrence" USING btree ("revocationPending", "workflowId");


--
-- Name: BrowserProfileBinding_id_organizationId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BrowserProfileBinding_id_organizationId_key" ON public."BrowserProfileBinding" USING btree (id, "organizationId");


--
-- Name: BrowserProfileBinding_organizationId_provider_profileId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BrowserProfileBinding_organizationId_provider_profileId_key" ON public."BrowserProfileBinding" USING btree ("organizationId", provider, "profileId");


--
-- Name: BrowserPublicationDelivery_organizationId_workflowId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BrowserPublicationDelivery_organizationId_workflowId_idx" ON public."BrowserPublicationDelivery" USING btree ("organizationId", "workflowId");


--
-- Name: ClippingClip_clippingId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ClippingClip_clippingId_idx" ON public."ClippingClip" USING btree ("clippingId");


--
-- Name: Clipping_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Clipping_deletedAt_idx" ON public."Clipping" USING btree ("deletedAt");


--
-- Name: Clipping_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Clipping_organizationId_idx" ON public."Clipping" USING btree ("organizationId");


--
-- Name: Comments_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Comments_createdAt_idx" ON public."Comments" USING btree ("createdAt");


--
-- Name: Comments_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Comments_deletedAt_idx" ON public."Comments" USING btree ("deletedAt");


--
-- Name: Comments_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Comments_organizationId_idx" ON public."Comments" USING btree ("organizationId");


--
-- Name: Comments_parentId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Comments_parentId_idx" ON public."Comments" USING btree ("parentId");


--
-- Name: Comments_postId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Comments_postId_idx" ON public."Comments" USING btree ("postId");


--
-- Name: Comments_resolvedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Comments_resolvedAt_idx" ON public."Comments" USING btree ("resolvedAt");


--
-- Name: Comments_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Comments_userId_idx" ON public."Comments" USING btree ("userId");


--
-- Name: Credits_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Credits_createdAt_idx" ON public."Credits" USING btree ("createdAt");


--
-- Name: Credits_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Credits_organizationId_idx" ON public."Credits" USING btree ("organizationId");


--
-- Name: Customer_orgId_name_deletedAt_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Customer_orgId_name_deletedAt_key" ON public."Customer" USING btree ("orgId", name, "deletedAt");


--
-- Name: Errors_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Errors_createdAt_idx" ON public."Errors" USING btree ("createdAt");


--
-- Name: Errors_createdAt_platform_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Errors_createdAt_platform_idx" ON public."Errors" USING btree ("createdAt", platform);


--
-- Name: Errors_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Errors_organizationId_idx" ON public."Errors" USING btree ("organizationId");


--
-- Name: ExisingPlugData_integrationId_methodName_value_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ExisingPlugData_integrationId_methodName_value_key" ON public."ExisingPlugData" USING btree ("integrationId", "methodName", value);


--
-- Name: GitHub_login_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GitHub_login_idx" ON public."GitHub" USING btree (login);


--
-- Name: GitHub_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GitHub_organizationId_idx" ON public."GitHub" USING btree ("organizationId");


--
-- Name: Integration_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Integration_createdAt_idx" ON public."Integration" USING btree ("createdAt");


--
-- Name: Integration_customerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Integration_customerId_idx" ON public."Integration" USING btree ("customerId");


--
-- Name: Integration_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Integration_deletedAt_idx" ON public."Integration" USING btree ("deletedAt");


--
-- Name: Integration_disabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Integration_disabled_idx" ON public."Integration" USING btree (disabled);


--
-- Name: Integration_inBetweenSteps_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Integration_inBetweenSteps_idx" ON public."Integration" USING btree ("inBetweenSteps");


--
-- Name: Integration_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Integration_organizationId_idx" ON public."Integration" USING btree ("organizationId");


--
-- Name: Integration_organizationId_internalId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Integration_organizationId_internalId_key" ON public."Integration" USING btree ("organizationId", "internalId");


--
-- Name: Integration_providerIdentifier_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Integration_providerIdentifier_idx" ON public."Integration" USING btree ("providerIdentifier");


--
-- Name: Integration_refreshNeeded_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Integration_refreshNeeded_idx" ON public."Integration" USING btree ("refreshNeeded");


--
-- Name: Integration_rootInternalId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Integration_rootInternalId_idx" ON public."Integration" USING btree ("rootInternalId");


--
-- Name: Integration_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Integration_updatedAt_idx" ON public."Integration" USING btree ("updatedAt");


--
-- Name: IntegrationsWebhooks_integrationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IntegrationsWebhooks_integrationId_idx" ON public."IntegrationsWebhooks" USING btree ("integrationId");


--
-- Name: IntegrationsWebhooks_integrationId_webhookId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IntegrationsWebhooks_integrationId_webhookId_key" ON public."IntegrationsWebhooks" USING btree ("integrationId", "webhookId");


--
-- Name: IntegrationsWebhooks_webhookId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IntegrationsWebhooks_webhookId_idx" ON public."IntegrationsWebhooks" USING btree ("webhookId");


--
-- Name: ItemUser_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ItemUser_key_idx" ON public."ItemUser" USING btree (key);


--
-- Name: ItemUser_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ItemUser_userId_idx" ON public."ItemUser" USING btree ("userId");


--
-- Name: ItemUser_userId_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ItemUser_userId_key_key" ON public."ItemUser" USING btree ("userId", key);


--
-- Name: Media_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Media_name_idx" ON public."Media" USING btree (name);


--
-- Name: Media_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Media_organizationId_idx" ON public."Media" USING btree ("organizationId");


--
-- Name: Media_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Media_type_idx" ON public."Media" USING btree (type);


--
-- Name: Mentions_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Mentions_createdAt_idx" ON public."Mentions" USING btree ("createdAt");


--
-- Name: MessagesGroup_buyerId_sellerId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "MessagesGroup_buyerId_sellerId_key" ON public."MessagesGroup" USING btree ("buyerId", "sellerId");


--
-- Name: MessagesGroup_buyerOrganizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "MessagesGroup_buyerOrganizationId_idx" ON public."MessagesGroup" USING btree ("buyerOrganizationId");


--
-- Name: MessagesGroup_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "MessagesGroup_createdAt_idx" ON public."MessagesGroup" USING btree ("createdAt");


--
-- Name: MessagesGroup_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "MessagesGroup_updatedAt_idx" ON public."MessagesGroup" USING btree ("updatedAt");


--
-- Name: Messages_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Messages_createdAt_idx" ON public."Messages" USING btree ("createdAt");


--
-- Name: Messages_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Messages_deletedAt_idx" ON public."Messages" USING btree ("deletedAt");


--
-- Name: Messages_groupId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Messages_groupId_idx" ON public."Messages" USING btree ("groupId");


--
-- Name: Notifications_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Notifications_createdAt_idx" ON public."Notifications" USING btree ("createdAt");


--
-- Name: Notifications_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Notifications_deletedAt_idx" ON public."Notifications" USING btree ("deletedAt");


--
-- Name: Notifications_organizationId_createdAt_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Notifications_organizationId_createdAt_deletedAt_idx" ON public."Notifications" USING btree ("organizationId", "createdAt", "deletedAt");


--
-- Name: Notifications_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Notifications_organizationId_idx" ON public."Notifications" USING btree ("organizationId");


--
-- Name: OAuthApp_clientId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthApp_clientId_idx" ON public."OAuthApp" USING btree ("clientId");


--
-- Name: OAuthApp_clientId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OAuthApp_clientId_key" ON public."OAuthApp" USING btree ("clientId");


--
-- Name: OAuthApp_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthApp_deletedAt_idx" ON public."OAuthApp" USING btree ("deletedAt");


--
-- Name: OAuthApp_dynamic_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthApp_dynamic_idx" ON public."OAuthApp" USING btree (dynamic);


--
-- Name: OAuthApp_organizationId_deletedAt_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OAuthApp_organizationId_deletedAt_key" ON public."OAuthApp" USING btree ("organizationId", "deletedAt");


--
-- Name: OAuthApp_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthApp_organizationId_idx" ON public."OAuthApp" USING btree ("organizationId");


--
-- Name: OAuthAuthorization_accessToken_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthAuthorization_accessToken_idx" ON public."OAuthAuthorization" USING btree ("accessToken");


--
-- Name: OAuthAuthorization_authorizationCode_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthAuthorization_authorizationCode_idx" ON public."OAuthAuthorization" USING btree ("authorizationCode");


--
-- Name: OAuthAuthorization_oauthAppId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthAuthorization_oauthAppId_idx" ON public."OAuthAuthorization" USING btree ("oauthAppId");


--
-- Name: OAuthAuthorization_oauthAppId_userId_organizationId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OAuthAuthorization_oauthAppId_userId_organizationId_key" ON public."OAuthAuthorization" USING btree ("oauthAppId", "userId", "organizationId");


--
-- Name: OAuthAuthorization_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthAuthorization_organizationId_idx" ON public."OAuthAuthorization" USING btree ("organizationId");


--
-- Name: OAuthAuthorization_revokedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthAuthorization_revokedAt_idx" ON public."OAuthAuthorization" USING btree ("revokedAt");


--
-- Name: OAuthAuthorization_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthAuthorization_userId_idx" ON public."OAuthAuthorization" USING btree ("userId");


--
-- Name: OAuthSelfHostedAuthorization_accessToken_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthSelfHostedAuthorization_accessToken_idx" ON public."OAuthSelfHostedAuthorization" USING btree ("accessToken");


--
-- Name: OAuthSelfHostedAuthorization_authorizationCode_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthSelfHostedAuthorization_authorizationCode_idx" ON public."OAuthSelfHostedAuthorization" USING btree ("authorizationCode");


--
-- Name: OAuthSelfHostedAuthorization_oauthAppId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthSelfHostedAuthorization_oauthAppId_idx" ON public."OAuthSelfHostedAuthorization" USING btree ("oauthAppId");


--
-- Name: OrderItems_integrationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrderItems_integrationId_idx" ON public."OrderItems" USING btree ("integrationId");


--
-- Name: OrderItems_orderId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrderItems_orderId_idx" ON public."OrderItems" USING btree ("orderId");


--
-- Name: Orders_buyerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Orders_buyerId_idx" ON public."Orders" USING btree ("buyerId");


--
-- Name: Orders_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Orders_createdAt_idx" ON public."Orders" USING btree ("createdAt");


--
-- Name: Orders_messageGroupId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Orders_messageGroupId_idx" ON public."Orders" USING btree ("messageGroupId");


--
-- Name: Orders_sellerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Orders_sellerId_idx" ON public."Orders" USING btree ("sellerId");


--
-- Name: Orders_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Orders_updatedAt_idx" ON public."Orders" USING btree ("updatedAt");


--
-- Name: Organization_apiKey_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Organization_apiKey_idx" ON public."Organization" USING btree ("apiKey");


--
-- Name: Organization_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Organization_deletedAt_idx" ON public."Organization" USING btree ("deletedAt");


--
-- Name: Organization_paymentId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Organization_paymentId_idx" ON public."Organization" USING btree ("paymentId");


--
-- Name: Organization_streakSince_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Organization_streakSince_idx" ON public."Organization" USING btree ("streakSince");


--
-- Name: Plugs_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Plugs_organizationId_idx" ON public."Plugs" USING btree ("organizationId");


--
-- Name: Plugs_plugFunction_integrationId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Plugs_plugFunction_integrationId_key" ON public."Plugs" USING btree ("plugFunction", "integrationId");


--
-- Name: Post_approvedSubmitForOrder_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_approvedSubmitForOrder_idx" ON public."Post" USING btree ("approvedSubmitForOrder");


--
-- Name: Post_batchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_batchId_idx" ON public."Post" USING btree ("batchId");


--
-- Name: Post_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_createdAt_idx" ON public."Post" USING btree ("createdAt");


--
-- Name: Post_creationMethod_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_creationMethod_idx" ON public."Post" USING btree ("creationMethod");


--
-- Name: Post_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_deletedAt_idx" ON public."Post" USING btree ("deletedAt");


--
-- Name: Post_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_group_idx" ON public."Post" USING btree ("group");


--
-- Name: Post_integrationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_integrationId_idx" ON public."Post" USING btree ("integrationId");


--
-- Name: Post_intervalInDays_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_intervalInDays_idx" ON public."Post" USING btree ("intervalInDays");


--
-- Name: Post_lastMessageId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_lastMessageId_idx" ON public."Post" USING btree ("lastMessageId");


--
-- Name: Post_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_organizationId_idx" ON public."Post" USING btree ("organizationId");


--
-- Name: Post_organizationId_publishDate_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_organizationId_publishDate_idx" ON public."Post" USING btree ("organizationId", "publishDate");


--
-- Name: Post_parentPostId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_parentPostId_idx" ON public."Post" USING btree ("parentPostId");


--
-- Name: Post_publishDate_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_publishDate_idx" ON public."Post" USING btree ("publishDate");


--
-- Name: Post_publishDate_state_deletedAt_parentPostId_integrationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_publishDate_state_deletedAt_parentPostId_integrationId_idx" ON public."Post" USING btree ("publishDate", state, "deletedAt", "parentPostId", "integrationId", "organizationId", "creationMethod");


--
-- Name: Post_releaseURL_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_releaseURL_idx" ON public."Post" USING btree ("releaseURL");


--
-- Name: Post_state_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_state_idx" ON public."Post" USING btree (state);


--
-- Name: Post_submittedForOrderId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_submittedForOrderId_idx" ON public."Post" USING btree ("submittedForOrderId");


--
-- Name: Post_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Post_updatedAt_idx" ON public."Post" USING btree ("updatedAt");


--
-- Name: Sets_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Sets_organizationId_idx" ON public."Sets" USING btree ("organizationId");


--
-- Name: Signatures_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Signatures_createdAt_idx" ON public."Signatures" USING btree ("createdAt");


--
-- Name: Signatures_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Signatures_deletedAt_idx" ON public."Signatures" USING btree ("deletedAt");


--
-- Name: Signatures_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Signatures_organizationId_idx" ON public."Signatures" USING btree ("organizationId");


--
-- Name: SocialMediaAgency_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SocialMediaAgency_deletedAt_idx" ON public."SocialMediaAgency" USING btree ("deletedAt");


--
-- Name: SocialMediaAgency_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SocialMediaAgency_id_idx" ON public."SocialMediaAgency" USING btree (id);


--
-- Name: SocialMediaAgency_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SocialMediaAgency_userId_idx" ON public."SocialMediaAgency" USING btree ("userId");


--
-- Name: SocialMediaAgency_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SocialMediaAgency_userId_key" ON public."SocialMediaAgency" USING btree ("userId");


--
-- Name: Star_login_date_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Star_login_date_key" ON public."Star" USING btree (login, date);


--
-- Name: Subscription_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Subscription_deletedAt_idx" ON public."Subscription" USING btree ("deletedAt");


--
-- Name: Subscription_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Subscription_organizationId_idx" ON public."Subscription" USING btree ("organizationId");


--
-- Name: Subscription_organizationId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Subscription_organizationId_key" ON public."Subscription" USING btree ("organizationId");


--
-- Name: TagsPosts_postId_tagId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TagsPosts_postId_tagId_key" ON public."TagsPosts" USING btree ("postId", "tagId");


--
-- Name: Tags_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Tags_deletedAt_idx" ON public."Tags" USING btree ("deletedAt");


--
-- Name: Tags_orgId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Tags_orgId_idx" ON public."Tags" USING btree ("orgId");


--
-- Name: ThirdParty_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ThirdParty_deletedAt_idx" ON public."ThirdParty" USING btree ("deletedAt");


--
-- Name: ThirdParty_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ThirdParty_organizationId_idx" ON public."ThirdParty" USING btree ("organizationId");


--
-- Name: ThirdParty_organizationId_internalId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ThirdParty_organizationId_internalId_key" ON public."ThirdParty" USING btree ("organizationId", "internalId");


--
-- Name: Trending_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Trending_hash_idx" ON public."Trending" USING btree (hash);


--
-- Name: Trending_language_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Trending_language_key" ON public."Trending" USING btree (language);


--
-- Name: UsedCodes_code_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UsedCodes_code_idx" ON public."UsedCodes" USING btree (code);


--
-- Name: UserOrganization_disabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserOrganization_disabled_idx" ON public."UserOrganization" USING btree (disabled);


--
-- Name: UserOrganization_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserOrganization_organizationId_idx" ON public."UserOrganization" USING btree ("organizationId");


--
-- Name: UserOrganization_userId_organizationId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UserOrganization_userId_organizationId_key" ON public."UserOrganization" USING btree ("userId", "organizationId");


--
-- Name: User_account_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_account_idx" ON public."User" USING btree (account);


--
-- Name: User_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_deletedAt_idx" ON public."User" USING btree ("deletedAt");


--
-- Name: User_email_providerName_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "User_email_providerName_key" ON public."User" USING btree (email, "providerName");


--
-- Name: User_inviteId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_inviteId_idx" ON public."User" USING btree ("inviteId");


--
-- Name: User_lastOnline_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_lastOnline_idx" ON public."User" USING btree ("lastOnline");


--
-- Name: User_lastReadNotifications_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_lastReadNotifications_idx" ON public."User" USING btree ("lastReadNotifications");


--
-- Name: User_pictureId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_pictureId_idx" ON public."User" USING btree ("pictureId");


--
-- Name: User_providerId_providerName_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_providerId_providerName_idx" ON public."User" USING btree ("providerId", "providerName");


--
-- Name: Webhooks_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Webhooks_deletedAt_idx" ON public."Webhooks" USING btree ("deletedAt");


--
-- Name: Webhooks_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Webhooks_organizationId_idx" ON public."Webhooks" USING btree ("organizationId");


--
-- Name: idx_channel_installations_platform_agent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_channel_installations_platform_agent ON public.mastra_channel_installations USING btree (platform, "agentId");


--
-- Name: idx_channel_installations_webhook; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_channel_installations_webhook ON public.mastra_channel_installations USING btree ("webhookId");


--
-- Name: idx_dataset_items_dataset_validto; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dataset_items_dataset_validto ON public.mastra_dataset_items USING btree ("datasetId", "validTo");


--
-- Name: idx_dataset_items_dataset_validto_deleted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dataset_items_dataset_validto_deleted ON public.mastra_dataset_items USING btree ("datasetId", "validTo", "isDeleted");


--
-- Name: idx_dataset_items_dataset_version; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dataset_items_dataset_version ON public.mastra_dataset_items USING btree ("datasetId", "datasetVersion");


--
-- Name: idx_dataset_items_external_id_history; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dataset_items_external_id_history ON public.mastra_dataset_items USING btree ("datasetId", "externalId", "datasetVersion");


--
-- Name: idx_dataset_items_org_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dataset_items_org_project ON public.mastra_dataset_items USING btree ("organizationId", "projectId");


--
-- Name: idx_dataset_versions_dataset_version; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dataset_versions_dataset_version ON public.mastra_dataset_versions USING btree ("datasetId", version);


--
-- Name: idx_dataset_versions_dataset_version_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_dataset_versions_dataset_version_unique ON public.mastra_dataset_versions USING btree ("datasetId", version);


--
-- Name: idx_datasets_candidate; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_datasets_candidate ON public.mastra_datasets USING btree ("candidateKey", "candidateId");


--
-- Name: idx_datasets_org_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_datasets_org_project ON public.mastra_datasets USING btree ("organizationId", "projectId");


--
-- Name: idx_experiment_results_exp_item_attempt; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_experiment_results_exp_item_attempt ON public.mastra_experiment_results USING btree ("experimentId", "itemId", attempt);


--
-- Name: idx_experiment_results_experimentid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_experiment_results_experimentid ON public.mastra_experiment_results USING btree ("experimentId");


--
-- Name: idx_experiment_results_org_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_experiment_results_org_project ON public.mastra_experiment_results USING btree ("organizationId", "projectId");


--
-- Name: idx_experiment_results_tags_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_experiment_results_tags_gin ON public.mastra_experiment_results USING gin (tags);


--
-- Name: idx_experiments_datasetid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_experiments_datasetid ON public.mastra_experiments USING btree ("datasetId");


--
-- Name: idx_experiments_grouping; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_experiments_grouping ON public.mastra_experiments USING btree ("experimentSetId", "comparisonId", "variantId", "trialIndex");


--
-- Name: idx_experiments_org_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_experiments_org_project ON public.mastra_experiments USING btree ("organizationId", "projectId");


--
-- Name: idx_favorites_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_favorites_entity ON public.mastra_favorites USING btree ("entityType", "entityId");


--
-- Name: idx_knowledge_activity_latest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_knowledge_activity_latest ON public.mastra_knowledge_activity USING btree (id DESC);


--
-- Name: idx_knowledge_mentions_record; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_knowledge_mentions_record ON public.mastra_knowledge_mentions USING btree ("recordId", "sourceType", "sourceId");


--
-- Name: idx_knowledge_nodes_identity; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_knowledge_nodes_identity ON public.mastra_knowledge_nodes USING btree (type, "scopeKey", "canonicalName");


--
-- Name: idx_knowledge_nodes_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_knowledge_nodes_scope ON public.mastra_knowledge_nodes USING btree ("scopeKey", type);


--
-- Name: idx_knowledge_outbox_claim; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_knowledge_outbox_claim ON public.mastra_knowledge_semantic_outbox USING btree (status, "availableAt", "createdAt");


--
-- Name: idx_knowledge_outbox_idempotency; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_knowledge_outbox_idempotency ON public.mastra_knowledge_semantic_outbox USING btree ("idempotencyKey");


--
-- Name: idx_knowledge_records_node_latest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_knowledge_records_node_latest ON public.mastra_knowledge_records USING btree (node, id DESC);


--
-- Name: idx_knowledge_records_thread_latest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_knowledge_records_thread_latest ON public.mastra_knowledge_records USING btree ("sourceThreadId", id DESC);


--
-- Name: idx_mastra_schedule_triggers_schedule_fire; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_mastra_schedule_triggers_schedule_fire ON public.mastra_schedule_triggers USING btree (schedule_id, actual_fire_at DESC);


--
-- Name: idx_mastra_schedules_status_next_fire; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_mastra_schedules_status_next_fire ON public.mastra_schedules USING btree (status, next_fire_at);


--
-- Name: idx_mcp_client_versions_client_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_mcp_client_versions_client_version ON public.mastra_mcp_client_versions USING btree ("mcpClientId", "versionNumber");


--
-- Name: idx_mcp_server_versions_server_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_mcp_server_versions_server_version ON public.mastra_mcp_server_versions USING btree ("mcpServerId", "versionNumber");


--
-- Name: idx_notifications_coalescing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_coalescing ON public.mastra_notifications USING btree ("threadId", source, kind, status, "agentId", "resourceId", "dedupeKey", "coalesceKey");


--
-- Name: idx_notifications_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_due ON public.mastra_notifications USING btree (status, "deliverAt", "summaryAt");


--
-- Name: idx_notifications_thread_status_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_thread_status_updated ON public.mastra_notifications USING btree ("threadId", status, "updatedAt");


--
-- Name: idx_om_lookup_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_om_lookup_key ON public.mastra_observational_memory USING btree ("lookupKey");


--
-- Name: idx_prompt_block_versions_block_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_prompt_block_versions_block_version ON public.mastra_prompt_block_versions USING btree ("blockId", "versionNumber");


--
-- Name: idx_scorer_definition_versions_def_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_scorer_definition_versions_def_version ON public.mastra_scorer_definition_versions USING btree ("scorerDefinitionId", "versionNumber");


--
-- Name: idx_skill_versions_skill_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_skill_versions_skill_version ON public.mastra_skill_versions USING btree ("skillId", "versionNumber");


--
-- Name: idx_tool_provider_connections_author; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tool_provider_connections_author ON public.mastra_tool_provider_connections USING btree ("authorId", "providerId", toolkit);


--
-- Name: idx_workflow_definitions_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_workflow_definitions_status ON public.mastra_workflow_definitions USING btree (status);


--
-- Name: idx_workspace_versions_workspace_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_workspace_versions_workspace_version ON public.mastra_workspace_versions USING btree ("workspaceId", "versionNumber");


--
-- Name: mastra_ai_spans_entitytype_entityid_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_ai_spans_entitytype_entityid_idx ON public.mastra_ai_spans USING btree ("entityType", "entityId");


--
-- Name: mastra_ai_spans_entitytype_entityname_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_ai_spans_entitytype_entityname_idx ON public.mastra_ai_spans USING btree ("entityType", "entityName");


--
-- Name: mastra_ai_spans_metadata_gin_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_ai_spans_metadata_gin_idx ON public.mastra_ai_spans USING gin (metadata);


--
-- Name: mastra_ai_spans_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_ai_spans_name_idx ON public.mastra_ai_spans USING btree (name);


--
-- Name: mastra_ai_spans_orgid_userid_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_ai_spans_orgid_userid_idx ON public.mastra_ai_spans USING btree ("organizationId", "userId");


--
-- Name: mastra_ai_spans_parentspanid_startedat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_ai_spans_parentspanid_startedat_idx ON public.mastra_ai_spans USING btree ("parentSpanId", "startedAt" DESC);


--
-- Name: mastra_ai_spans_spantype_startedat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_ai_spans_spantype_startedat_idx ON public.mastra_ai_spans USING btree ("spanType", "startedAt" DESC);


--
-- Name: mastra_ai_spans_tags_gin_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_ai_spans_tags_gin_idx ON public.mastra_ai_spans USING gin (tags);


--
-- Name: mastra_ai_spans_traceid_startedat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_ai_spans_traceid_startedat_idx ON public.mastra_ai_spans USING btree ("traceId", "startedAt" DESC);


--
-- Name: mastra_bg_tasks_agent_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_bg_tasks_agent_status_idx ON public.mastra_background_tasks USING btree (agent_id, status);


--
-- Name: mastra_bg_tasks_status_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_bg_tasks_status_created_at_idx ON public.mastra_background_tasks USING btree (status, "createdAt");


--
-- Name: mastra_bg_tasks_thread_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_bg_tasks_thread_idx ON public.mastra_background_tasks USING btree (thread_id, "createdAt");


--
-- Name: mastra_bg_tasks_tool_call_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_bg_tasks_tool_call_idx ON public.mastra_background_tasks USING btree (tool_call_id);


--
-- Name: mastra_messages_thread_id_createdat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_messages_thread_id_createdat_idx ON public.mastra_messages USING btree (thread_id, "createdAt" DESC);


--
-- Name: mastra_scores_trace_id_span_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_scores_trace_id_span_id_created_at_idx ON public.mastra_scorers USING btree ("traceId", "spanId", "createdAt" DESC);


--
-- Name: mastra_threads_resourceid_createdat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_threads_resourceid_createdat_idx ON public.mastra_threads USING btree ("resourceId", "createdAt" DESC);


--
-- Name: mastra_workflow_snapshot_name_createdat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX mastra_workflow_snapshot_name_createdat_idx ON public.mastra_workflow_snapshot USING btree (workflow_name, "createdAt" DESC);


--
-- Name: public_mastra_ai_spans_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX public_mastra_ai_spans_name_idx ON public.mastra_ai_spans USING btree (name);


--
-- Name: public_mastra_ai_spans_parentspanid_startedat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX public_mastra_ai_spans_parentspanid_startedat_idx ON public.mastra_ai_spans USING btree ("parentSpanId", "startedAt" DESC);


--
-- Name: public_mastra_ai_spans_spantype_startedat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX public_mastra_ai_spans_spantype_startedat_idx ON public.mastra_ai_spans USING btree ("spanType", "startedAt" DESC);


--
-- Name: public_mastra_ai_spans_traceid_startedat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX public_mastra_ai_spans_traceid_startedat_idx ON public.mastra_ai_spans USING btree ("traceId", "startedAt" DESC);


--
-- Name: public_mastra_evals_agent_name_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX public_mastra_evals_agent_name_created_at_idx ON public.mastra_evals USING btree (agent_name, created_at DESC);


--
-- Name: public_mastra_messages_thread_id_createdat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX public_mastra_messages_thread_id_createdat_idx ON public.mastra_messages USING btree (thread_id, "createdAt" DESC);


--
-- Name: public_mastra_scores_trace_id_span_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX public_mastra_scores_trace_id_span_id_created_at_idx ON public.mastra_scorers USING btree ("traceId", "spanId", "createdAt" DESC);


--
-- Name: public_mastra_threads_resourceid_createdat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX public_mastra_threads_resourceid_createdat_idx ON public.mastra_threads USING btree ("resourceId", "createdAt" DESC);


--
-- Name: public_mastra_traces_name_starttime_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX public_mastra_traces_name_starttime_idx ON public.mastra_traces USING btree (name, "startTime" DESC);


--
-- Name: public_mastra_workflow_snapshot_workflow_name_run_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX public_mastra_workflow_snapshot_workflow_name_run_id_key ON public.mastra_workflow_snapshot USING btree (workflow_name, run_id);


--
-- Name: AcceptedOrganizationInvite AcceptedOrganizationInvite_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AcceptedOrganizationInvite"
    ADD CONSTRAINT "AcceptedOrganizationInvite_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AutoPost AutoPost_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AutoPost"
    ADD CONSTRAINT "AutoPost_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BrowserPostOccurrence BrowserPostOccurrence_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BrowserPostOccurrence"
    ADD CONSTRAINT "BrowserPostOccurrence_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."Post"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BrowserProfileBinding BrowserProfileBinding_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BrowserProfileBinding"
    ADD CONSTRAINT "BrowserProfileBinding_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."BrowserPublishingMerchant"("organizationId") ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BrowserPublicationDelivery BrowserPublicationDelivery_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BrowserPublicationDelivery"
    ADD CONSTRAINT "BrowserPublicationDelivery_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BrowserPublishingMerchant BrowserPublishingMerchant_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BrowserPublishingMerchant"
    ADD CONSTRAINT "BrowserPublishingMerchant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ClippingClip ClippingClip_clippingId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ClippingClip"
    ADD CONSTRAINT "ClippingClip_clippingId_fkey" FOREIGN KEY ("clippingId") REFERENCES public."Clipping"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Clipping Clipping_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Clipping"
    ADD CONSTRAINT "Clipping_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Comments Comments_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Comments"
    ADD CONSTRAINT "Comments_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Comments Comments_parentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Comments"
    ADD CONSTRAINT "Comments_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES public."Comments"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Comments Comments_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Comments"
    ADD CONSTRAINT "Comments_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."Post"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Comments Comments_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Comments"
    ADD CONSTRAINT "Comments_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Credits Credits_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Credits"
    ADD CONSTRAINT "Credits_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Customer Customer_orgId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Customer"
    ADD CONSTRAINT "Customer_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Errors Errors_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Errors"
    ADD CONSTRAINT "Errors_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Errors Errors_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Errors"
    ADD CONSTRAINT "Errors_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."Post"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ExisingPlugData ExisingPlugData_integrationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ExisingPlugData"
    ADD CONSTRAINT "ExisingPlugData_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES public."Integration"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: GitHub GitHub_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GitHub"
    ADD CONSTRAINT "GitHub_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Integration Integration_browserBindingId_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Integration"
    ADD CONSTRAINT "Integration_browserBindingId_organizationId_fkey" FOREIGN KEY ("browserBindingId", "organizationId") REFERENCES public."BrowserProfileBinding"(id, "organizationId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Integration Integration_customerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Integration"
    ADD CONSTRAINT "Integration_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES public."Customer"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Integration Integration_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Integration"
    ADD CONSTRAINT "Integration_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: IntegrationsWebhooks IntegrationsWebhooks_integrationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."IntegrationsWebhooks"
    ADD CONSTRAINT "IntegrationsWebhooks_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES public."Integration"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: IntegrationsWebhooks IntegrationsWebhooks_webhookId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."IntegrationsWebhooks"
    ADD CONSTRAINT "IntegrationsWebhooks_webhookId_fkey" FOREIGN KEY ("webhookId") REFERENCES public."Webhooks"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ItemUser ItemUser_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ItemUser"
    ADD CONSTRAINT "ItemUser_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Media Media_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Media"
    ADD CONSTRAINT "Media_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: MessagesGroup MessagesGroup_buyerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."MessagesGroup"
    ADD CONSTRAINT "MessagesGroup_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: MessagesGroup MessagesGroup_buyerOrganizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."MessagesGroup"
    ADD CONSTRAINT "MessagesGroup_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: MessagesGroup MessagesGroup_sellerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."MessagesGroup"
    ADD CONSTRAINT "MessagesGroup_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Messages Messages_groupId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Messages"
    ADD CONSTRAINT "Messages_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES public."MessagesGroup"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Notifications Notifications_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Notifications"
    ADD CONSTRAINT "Notifications_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OAuthApp OAuthApp_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OAuthApp"
    ADD CONSTRAINT "OAuthApp_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: OAuthApp OAuthApp_pictureId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OAuthApp"
    ADD CONSTRAINT "OAuthApp_pictureId_fkey" FOREIGN KEY ("pictureId") REFERENCES public."Media"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: OAuthAuthorization OAuthAuthorization_oauthAppId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OAuthAuthorization"
    ADD CONSTRAINT "OAuthAuthorization_oauthAppId_fkey" FOREIGN KEY ("oauthAppId") REFERENCES public."OAuthApp"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OAuthAuthorization OAuthAuthorization_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OAuthAuthorization"
    ADD CONSTRAINT "OAuthAuthorization_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OAuthAuthorization OAuthAuthorization_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OAuthAuthorization"
    ADD CONSTRAINT "OAuthAuthorization_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OAuthSelfHostedAuthorization OAuthSelfHostedAuthorization_oauthAppId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OAuthSelfHostedAuthorization"
    ADD CONSTRAINT "OAuthSelfHostedAuthorization_oauthAppId_fkey" FOREIGN KEY ("oauthAppId") REFERENCES public."OAuthApp"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrderItems OrderItems_integrationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrderItems"
    ADD CONSTRAINT "OrderItems_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES public."Integration"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrderItems OrderItems_orderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrderItems"
    ADD CONSTRAINT "OrderItems_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES public."Orders"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Orders Orders_buyerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Orders"
    ADD CONSTRAINT "Orders_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Orders Orders_messageGroupId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Orders"
    ADD CONSTRAINT "Orders_messageGroupId_fkey" FOREIGN KEY ("messageGroupId") REFERENCES public."MessagesGroup"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Orders Orders_sellerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Orders"
    ADD CONSTRAINT "Orders_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PayoutProblems PayoutProblems_orderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PayoutProblems"
    ADD CONSTRAINT "PayoutProblems_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES public."Orders"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PayoutProblems PayoutProblems_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PayoutProblems"
    ADD CONSTRAINT "PayoutProblems_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."Post"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: PayoutProblems PayoutProblems_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PayoutProblems"
    ADD CONSTRAINT "PayoutProblems_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Plugs Plugs_integrationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Plugs"
    ADD CONSTRAINT "Plugs_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES public."Integration"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Plugs Plugs_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Plugs"
    ADD CONSTRAINT "Plugs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Post Post_integrationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Post"
    ADD CONSTRAINT "Post_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES public."Integration"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Post Post_lastMessageId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Post"
    ADD CONSTRAINT "Post_lastMessageId_fkey" FOREIGN KEY ("lastMessageId") REFERENCES public."Messages"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Post Post_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Post"
    ADD CONSTRAINT "Post_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Post Post_parentPostId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Post"
    ADD CONSTRAINT "Post_parentPostId_fkey" FOREIGN KEY ("parentPostId") REFERENCES public."Post"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Post Post_submittedForOrderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Post"
    ADD CONSTRAINT "Post_submittedForOrderId_fkey" FOREIGN KEY ("submittedForOrderId") REFERENCES public."Orders"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Post Post_submittedForOrganizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Post"
    ADD CONSTRAINT "Post_submittedForOrganizationId_fkey" FOREIGN KEY ("submittedForOrganizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Sets Sets_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Sets"
    ADD CONSTRAINT "Sets_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Signatures Signatures_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Signatures"
    ADD CONSTRAINT "Signatures_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SocialMediaAgencyNiche SocialMediaAgencyNiche_agencyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SocialMediaAgencyNiche"
    ADD CONSTRAINT "SocialMediaAgencyNiche_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES public."SocialMediaAgency"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SocialMediaAgency SocialMediaAgency_logoId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SocialMediaAgency"
    ADD CONSTRAINT "SocialMediaAgency_logoId_fkey" FOREIGN KEY ("logoId") REFERENCES public."Media"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: SocialMediaAgency SocialMediaAgency_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SocialMediaAgency"
    ADD CONSTRAINT "SocialMediaAgency_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Subscription Subscription_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Subscription"
    ADD CONSTRAINT "Subscription_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TagsPosts TagsPosts_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TagsPosts"
    ADD CONSTRAINT "TagsPosts_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."Post"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TagsPosts TagsPosts_tagId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TagsPosts"
    ADD CONSTRAINT "TagsPosts_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES public."Tags"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Tags Tags_orgId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Tags"
    ADD CONSTRAINT "Tags_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ThirdParty ThirdParty_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ThirdParty"
    ADD CONSTRAINT "ThirdParty_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: UsedCodes UsedCodes_orgId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UsedCodes"
    ADD CONSTRAINT "UsedCodes_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: UserOrganization UserOrganization_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserOrganization"
    ADD CONSTRAINT "UserOrganization_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: UserOrganization UserOrganization_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserOrganization"
    ADD CONSTRAINT "UserOrganization_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: User User_pictureId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."User"
    ADD CONSTRAINT "User_pictureId_fkey" FOREIGN KEY ("pictureId") REFERENCES public."Media"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Webhooks Webhooks_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Webhooks"
    ADD CONSTRAINT "Webhooks_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- PostgreSQL database dump complete
--

\unrestrict 3w2kh7daVlscIlc4E31UMW9pjEpGzXvCmf15XgayEXasSi7omwVLJCDGDU56Z3F

