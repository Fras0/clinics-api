import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

import { CurrentAuth } from '../../common/decorators/current-auth.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantScoped } from '../../common/decorators/tenant-scoped.decorator';
import type { AuthContext } from '../../common/guards/jwt-auth.guard';
import { CreateTherapyCategoryDto } from './dto/create-therapy-category.dto';
import { UpdateTherapyCategoryDto } from './dto/update-therapy-category.dto';
import { TherapyCategoriesService } from './therapy-categories.service';

@ApiTags('Therapy Categories')
@ApiBearerAuth()
@TenantScoped()
@Controller('therapy-categories')
export class TherapyCategoriesController {
  constructor(private readonly categories: TherapyCategoriesService) {}

  @Get()
  @ApiOperation({ summary: 'List therapy categories for the current tenant' })
  @ApiResponse({ status: 200, description: 'List of therapy categories' })
  async list(
    @CurrentAuth() auth: AuthContext,
    @Query('includeInactive') includeInactive?: string,
  ) {
    return this.categories.list(auth, includeInactive === 'true');
  }

  @Post()
  @Roles('ADMIN')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a therapy category within the current tenant' })
  @ApiResponse({ status: 201, description: 'Therapy category created' })
  @ApiResponse({ status: 409, description: 'Category name already exists in this tenant' })
  async create(@CurrentAuth() auth: AuthContext, @Body() body: CreateTherapyCategoryDto) {
    return this.categories.create(auth, body);
  }

  @Patch(':categoryId')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Update a therapy category within the current tenant' })
  @ApiResponse({ status: 200, description: 'Therapy category updated' })
  @ApiResponse({ status: 404, description: 'Therapy category not found' })
  async update(
    @CurrentAuth() auth: AuthContext,
    @Param('categoryId', new ParseUUIDPipe()) categoryId: string,
    @Body() body: UpdateTherapyCategoryDto,
  ) {
    return this.categories.update(auth, categoryId, body);
  }

  @Delete(':categoryId')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Delete or soft-deactivate a therapy category' })
  @ApiResponse({ status: 200, description: 'Therapy category deleted or deactivated' })
  @ApiResponse({ status: 404, description: 'Therapy category not found' })
  async remove(
    @CurrentAuth() auth: AuthContext,
    @Param('categoryId', new ParseUUIDPipe()) categoryId: string,
  ) {
    return this.categories.remove(auth, categoryId);
  }
}
