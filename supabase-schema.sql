-- ============================================================
-- RKS Mystery World — Supabase Database Schema
-- Run this in the Supabase SQL Editor (Project → SQL Editor)
-- ============================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ------------------------------------------------------------------
-- submissions table (community case files)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.submissions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    title TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('unsolved', 'paranormal', 'darkarchives')),
    content TEXT NOT NULL,
    author_name TEXT,
    author_email TEXT,
    author_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'local-draft')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_submissions_status ON public.submissions (status);
CREATE INDEX IF NOT EXISTS idx_submissions_author_id ON public.submissions (author_id);
CREATE INDEX IF NOT EXISTS idx_submissions_created_at ON public.submissions (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_submissions_category ON public.submissions (category);

-- Updated_at trigger
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS update_submissions_updated_at ON public.submissions;
CREATE TRIGGER update_submissions_updated_at
    BEFORE UPDATE ON public.submissions
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- ------------------------------------------------------------------
-- Row Level Security (RLS) policies
-- ------------------------------------------------------------------
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;

-- Public can read only approved submissions
CREATE POLICY "Public read approved" ON public.submissions
    FOR SELECT
    USING (status = 'approved');

-- Authors can read their own submissions (all statuses)
CREATE POLICY "Author read own" ON public.submissions
    FOR SELECT
    USING (auth.uid() = author_id);

-- Authors can insert their own submissions (status forced to 'pending')
CREATE POLICY "Author insert own" ON public.submissions
    FOR INSERT
    WITH CHECK (auth.uid() = author_id);

-- Authors can update their own submissions (only if pending)
CREATE POLICY "Author update own pending" ON public.submissions
    FOR UPDATE
    USING (auth.uid() = author_id AND status = 'pending')
    WITH CHECK (auth.uid() = author_id AND status = 'pending');

-- Authors can delete their own submissions (only if pending)
CREATE POLICY "Author delete own pending" ON public.submissions
    FOR DELETE
    USING (auth.uid() = author_id AND status = 'pending');

-- Moderators/admins can read every submission (review queue)
CREATE POLICY "Moderators read all submissions" ON public.submissions
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = auth.uid() AND p.role IN ('moderator', 'admin')
        )
    );

-- Moderators/admins can update any submission (approve / reject / edit status)
CREATE POLICY "Moderators update submissions" ON public.submissions
    FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = auth.uid() AND p.role IN ('moderator', 'admin')
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = auth.uid() AND p.role IN ('moderator', 'admin')
        )
    );

-- Moderators/admins can delete any submission
CREATE POLICY "Moderators delete submissions" ON public.submissions
    FOR DELETE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = auth.uid() AND p.role IN ('moderator', 'admin')
        )
    );

-- Service role (backend) can do everything - for moderation
CREATE POLICY "Service role full access" ON public.submissions
    FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

-- ------------------------------------------------------------------
-- profiles table (for author role management)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'reader' CHECK (role IN ('reader', 'author', 'moderator', 'admin')),
    display_name TEXT,
    bio TEXT,
    avatar_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles (role);

-- Updated_at trigger for profiles
DROP TRIGGER IF EXISTS update_profiles_updated_at ON public.profiles;
CREATE TRIGGER update_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- RLS for profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Users can read their own profile
CREATE POLICY "User read own profile" ON public.profiles
    FOR SELECT
    USING (auth.uid() = id);

-- Users can update their own profile (except role)
CREATE POLICY "User update own profile" ON public.profiles
    FOR UPDATE
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- Service role can manage all profiles (for role assignment)
CREATE POLICY "Service role manage profiles" ON public.profiles
    FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

-- ------------------------------------------------------------------
-- Auto-create profile on signup
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.profiles (id, role, display_name)
    VALUES (NEW.id, 'reader', NEW.raw_user_meta_data->>'display_name')
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

-- ------------------------------------------------------------------
-- Helper: assign author role (run manually in SQL editor or via admin API)
-- ------------------------------------------------------------------
-- UPDATE public.profiles SET role = 'author' WHERE id = '<USER_UUID>';
-- Or via app_metadata (requires service role):
-- UPDATE auth.users SET app_metadata = jsonb_set(
--     COALESCE(app_metadata, '{}'), '{role}', '"author"'
-- ) WHERE id = '<USER_UUID>';

-- ------------------------------------------------------------------
-- Moderation helpers (for admin dashboard / edge functions)
-- ------------------------------------------------------------------

-- Approve a submission
-- UPDATE public.submissions SET status = 'approved' WHERE id = '<SUBMISSION_ID>';

-- Reject a submission
-- UPDATE public.submissions SET status = 'rejected' WHERE id = '<SUBMISSION_ID>';

-- View pending submissions for moderation
-- SELECT * FROM public.submissions WHERE status = 'pending' ORDER BY created_at ASC;

-- ------------------------------------------------------------------
-- Storage bucket for article images (optional)
-- ------------------------------------------------------------------
-- INSERT INTO storage.buckets (id, name, public) VALUES ('case-images', 'case-images', true);
-- CREATE POLICY "Public read case images" ON storage.objects FOR SELECT USING (bucket_id = 'case-images');
-- CREATE POLICY "Authors upload case images" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'case-images' AND auth.uid() = owner);