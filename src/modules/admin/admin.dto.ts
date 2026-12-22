import { PartialType } from '@nestjs/mapped-types';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested,
} from 'class-validator';
import { Trim, Lower } from '../../common/validation';

const T = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export class AnimalTypeDto {
  @Trim() @IsString() @Length(1, 50) name: string;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
export class BreedDto {
  @IsUUID() animalTypeId: string;
  @Trim() @IsString() @Length(1, 80) name: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
export class SymptomDto {
  @Lower() @IsString() @Matches(/^[a-z0-9_]{2,40}$/) code: string;
  @Trim() @IsString() @Length(1, 120) name: string;
  @IsOptional() @Trim() @IsString() @Length(1, 1000) description?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
export class ConditionDto {
  @Lower() @IsString() @Matches(/^[a-z0-9-]{2,80}$/) slug: string;
  @Trim() @IsString() @Length(1, 150) name: string;
  @IsOptional() @Trim() @IsString() @Length(1, 2000) description?: string;
  @IsIn(['routine', 'urgent', 'emergency']) urgency: 'routine' | 'urgent' | 'emergency';
  @IsOptional() @IsBoolean() isActive?: boolean;
}
export class SafetyRuleDto {
  @IsIn(['emergency', 'refuse_medication']) type: 'emergency' | 'refuse_medication';
  @Lower() @IsString() @Length(2, 120) phrase: string;
  @IsOptional() @Lower() @IsString() @Length(1, 30) species?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
export class KbEntryDto {
  @Trim() @IsString() @Length(1, 200) topic: string;
  @Lower() @IsIn(['kucing', 'anjing', 'kelinci', 'hamster', 'umum']) species: string;
  @Trim() @IsString() @Length(10, 8000) body: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
export class QuestionDto {
  @Trim() @IsString() @Length(3, 500) text: string;
  @IsIn(['symptom', 'duration', 'red_flag']) kind: 'symptom' | 'duration' | 'red_flag';
  @IsInt() @Min(1) @Max(100) orderNo: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
export class OptionDto {
  @IsUUID() questionId: string;
  @Trim() @IsString() @Length(1, 300) label: string;
  @IsInt() @Min(1) @Max(50) orderNo: number;
  @IsOptional() @IsUUID() symptomId?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10) severityPoints?: number;
  @IsOptional() @IsBoolean() isRedFlag?: boolean;
}
export class ProviderDto {
  @Trim() @IsString() @Length(1, 150) name: string;
  @IsOptional() @Trim() @IsString() @Length(1, 150) tagline?: string;
  @Trim() @IsString() @Length(3, 500) address: string;
  @IsNumber({ maxDecimalPlaces: 6 }) @Min(-90) @Max(90) latitude: number;
  @IsNumber({ maxDecimalPlaces: 6 }) @Min(-180) @Max(180) longitude: number;
  @IsOptional() @Trim() @IsString() @Matches(/^[0-9+][0-9\s-]{5,23}$/) phone?: string;
  @IsOptional() @Matches(T) openTime?: string;
  @IsOptional() @Matches(T) closeTime?: string;
  @IsOptional() @IsBoolean() is24h?: boolean;
  @IsOptional() @IsBoolean() isEmergency?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(24) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { each: true }) slotTimes?: string[];
  @IsOptional() @IsInt() @Min(10) @Max(240) slotMinutes?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export const Upd = {
  AnimalType: PartialType(AnimalTypeDto), Breed: PartialType(BreedDto), Symptom: PartialType(SymptomDto),
  Condition: PartialType(ConditionDto), SafetyRule: PartialType(SafetyRuleDto), KbEntry: PartialType(KbEntryDto),
  Question: PartialType(QuestionDto), Option: PartialType(OptionDto), Provider: PartialType(ProviderDto),
};

export class CareStepsDto {
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @Length(1, 500, { each: true }) steps: string[];
}
export class ConditionSymptomsDto {
  @IsArray() @ArrayMaxSize(30) items: Array<{ symptomId: string; weight: number }>;
}
export class ProviderServicesDto {
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) codes: string[];
}
export class UpdateUserAdminDto {
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) roles?: string[];
}
export class BookingStatusDto {
  @IsIn(['confirmed', 'cancelled', 'completed', 'no_show']) status: 'confirmed' | 'cancelled' | 'completed' | 'no_show';
}
export class AdminListQuery {
  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(1) page: number = 1;
  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(100) limit: number = 20;
  @IsOptional() @Trim() @IsString() @Length(1, 100) search?: string;
  @IsOptional() @IsString() @Length(1, 30) status?: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsUUID() petId?: string;
}
